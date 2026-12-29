// Playwright and an isolated PostgreSQL schema. Never run Dev against the current checkout.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { createSite } from '../../scripts/create-site.ts';
import { testSchema } from '../helpers/database.ts';

const cleanups: (() => void | Promise<void>)[] = [];
const lifecycleOnly = process.argv.includes('--lifecycle-only');

async function freePort() {
  const net = createServer();
  await new Promise<void>((ok, fail) => net.once('error', fail).listen(0, '127.0.0.1', ok));
  const address = net.address();
  assert.ok(address && typeof address === 'object');
  await new Promise<void>(ok => net.close(() => ok()));
  return address.port;
}

async function run() {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-dev-hmr-'));
  cleanups.push(() => rm(temp, { recursive: true, force: true }));
  const db = await testSchema({ after(action) { cleanups.push(action); } });
  const cwd = join(temp, 'project');
  const mod = join(temp, 'local module');
  const port = await freePort();
  const origin = 'http://127.0.0.1:' + port;
  const password = randomUUID();
  await createSite(cwd);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR,
    PORT: String(port), HOST: '127.0.0.1', DEV_DATABASE_URL: db.url, DEV_SEED_PASSWORD: password,
    REQUEST_TOKEN_SECRET: (randomUUID() + randomUUID()).replaceAll('-', ''),
  };
  const filter = (value: string) => value.replaceAll(db.url, '[db]').replaceAll(password, '[password]')
    .replaceAll(env.REQUEST_TOKEN_SECRET, '[secret]').replace(/postgres(?:ql)?:\/\/\S+/gi, '[db]');
  function cli(...args: string[]) {
    const child = spawnSync(process.execPath, ['--no-env-file', ...args], { cwd, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(child.status, 0, filter(child.stderr.slice(-800)));
  }
  cli('install', '--offline', '--frozen-lockfile');
  for (const dir of ['src', 'admin/blocks', 'islands', 'migrations']) await mkdir(join(mod, dir), { recursive: true });
  const descriptor = {
    formatVersion: 1, name: 'neighbor', version: '1.0.0', kind: 'module', publisher: 'local',
    requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
    dependencies: {}, optionalDependencies: {}, locales: [], capabilities: ['admin', 'islands'], migrations: [],
    entrypoints: { server: 'server/index.js', admin: 'admin/index.js', islands: 'islands/manifest.json' },
  };
  await writeFile(join(mod, 'extension.json'), JSON.stringify(descriptor));
  const admin = join(mod, 'admin/blocks/Screen.svelte');
  const island = join(mod, 'islands/Counter.svelte');
  const component = `<script>let { number }=$props();</script><button onclick={() => number += 1}>Counter {number}</button>`;
  await writeFile(island, component);
  const ssr = join(cwd, 'counter.mjs');
  await writeFile(ssr, compile(component, { generate: 'server', filename: 'Counter.svelte' }).js.code);
  const { body } = render((await import(pathToFileURL(ssr).href)).default, { props: { number: 7 } });
  const firstField = '<label>Article<input bind:value={draft} /></label>';
  const secondField = '<label>Subtitle<input /></label>';
  const screen = `<script>
      import {onMount} from 'svelte';
      let draft=$state(''), ready=$state(false);
      onMount(() => { const timer=setTimeout(() => ready=true, 175); return () => clearTimeout(timer); });
    </script>
    <h1>Neighbor A</h1>{#if ready}${firstField}${secondField}<p>{draft}</p>{/if}
    <style>h1 {color: rgb(51, 60, 90)}</style>`;
  await writeFile(admin, screen);
  await writeFile(join(mod, 'src/Block.svelte'), '<p>dev-only-neighbor-block</p>');
  const script = join(mod, 'src/extension.ts');
  const moduleCode = `import { defineModule } from '@zveno/module-kit';
    import { fileURLToPath } from 'node:url';
    const file = (name) => fileURLToPath(new URL('../' + name, import.meta.url));
    export default defineModule({
      name:'neighbor',version:'1.0.0', migrations: [],
      islands:{ click:file('islands/Counter.svelte') },
      blocks:{ sample:file('src/Block.svelte') }, builder:{blocks:[{name:'sample'}]},
      admin:{group:{label:'Local'}, menu:[{path:'text', label:'Neighbor'}],
        pages:[{path:'text',component:file('admin/blocks/Screen.svelte')}]},
      registerSite(app, context) {
        app.get('/neighbor-version', async () => ({ value:'A', pid: process.pid }));
        app.get('/neighbor', async (_, reply) => {
          const {head, body} = context.islands.render('click', {number:7}, ${JSON.stringify(body)});
          return reply.type('text/html').send('<!doctype html><html><head>'+head+'</head><body>'+body+'</body></html>');
        });
      }
    });`;
  await writeFile(script, moduleCode);
  cli('run', 'cms', 'module', 'link', mod);
  const child = spawn(process.execPath, ['--no-env-file', 'run', 'dev', '--external-db', '--seed'], {
    env, cwd, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise<void>(done => child.once('close', () => done()));
  let log = '';
  for (const channel of [child.stdout, child.stderr]) {
    channel.on('data', chunk => { log += filter(chunk.toString()); });
  }
  let stopped = false;
  async function stop() {
    if (stopped) return;
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), 12000);
    try { await exited; } finally { clearTimeout(kill); }
    stopped = true;
  }
  cleanups.push(stop);
  async function waitFor(test: () => boolean | Promise<boolean>, label: string, ms = 30000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
      if (await test()) return;
      await delay(120);
    }
    throw new Error('Dev did not ' + label + '\n' + log.split('\n').filter(l => !l.startsWith('{')).slice(-18).join('\n'));
  }
  async function version() {
    const response = await fetch(origin + '/_site/neighbor-version', { signal: AbortSignal.timeout(2000) }).catch(() => undefined);
    return response?.ok ? response.json() as Promise<{ value: string; pid: number }> : undefined;
  }
  await waitFor(() => log.includes('Admin: '), 'start', 60000);
  const initial = await version();
  assert.ok(initial?.pid && initial.value === 'A', 'Dev did not connect the linked module');
  const readyCount = () => log.split('Admin: ').length - 1;
  console.log('Dev serves the linked module');
  const files = async (dir: string) => {
    const paths = await readdir(join(cwd, dir), { recursive: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return Promise.all(paths.filter(name => /\.(js|json)$/.test(name)).map(name => readFile(join(cwd, dir, name), 'utf8')));
  };
  assert.ok(!(await files('dist')).some(body => /Neighbor A|neighbor\.click|dev-only-neighbor-block/.test(body)),
    'ordinary build includes linked code');
  const installed = await files('themes');
  assert.ok(installed.length && !installed.some(body => body.includes('dev-only-neighbor-block')),
    'installed theme includes linked code');
  const browser = lifecycleOnly ? undefined : await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const errors: string[] = [];
  if (browser) cleanups.push(() => browser.close());
  const ssrPage = await browser?.newPage();
  if (ssrPage) await ssrPage.goto(origin + '/blog');
  if (browser) {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      context.on('page', page => {
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => {
          if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
        });
      });
      const page = await context.newPage();
      await page.goto(origin + '/admin');
      await page.locator('input[type=email]').fill('admin@zveno.local');
      const secret = page.locator('input[type=password]');
      await secret.fill(password);
      await secret.press('Enter');
      await page.getByRole('button', { name: 'Войти', exact: true }).waitFor({ state: 'hidden' });
      await page.goto(origin + '/admin/neighbor/text');
      const field = page.getByRole('textbox', { name: 'Article' });
      await field.focus();
      const text = 'article ' + width;
      await page.keyboard.type(text);
      const start = await page.evaluate(() => performance.timeOrigin);
      const next = screen.replace('Neighbor A', 'Neighbor ' + width)
        .replace(firstField + secondField, secondField + firstField);
      await writeFile(admin, next);
      await page.getByRole('heading', { name: 'Neighbor ' + width }).waitFor({ timeout: 12000 });
      await page.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await field.inputValue(), text);
      assert.ok(await field.evaluate(node => document.activeElement === node));
      assert.equal(await page.getByRole('textbox', { name: 'Subtitle' }).inputValue(), '');
      await writeFile(admin, next.replace('51, 60, 90', '90, 60, 51'));
      await page.waitForFunction(() => getComputedStyle(document.querySelector('h1')!).color === 'rgb(90, 60, 51)');
      assert.equal(await field.inputValue(), text);
      assert.equal(await page.evaluate(() => performance.timeOrigin), start);
      const tokens = join(cwd, 'design/system/tokens.css');
      await writeFile(tokens, (await readFile(tokens, 'utf8')) + '\n:root {--dev-test: ' + width + ';}\n');
      await ssrPage!.waitForFunction(value => getComputedStyle(document.documentElement)
        .getPropertyValue('--dev-test').trim() === value, String(width), { timeout: 10000 });
      assert.equal(await page.evaluate(() => performance.timeOrigin), start);
      assert.equal(await field.inputValue(), text);
      const publicPage = await context.newPage();
      await publicPage.goto(origin + '/_site/neighbor');
      const first = publicPage.getByRole('button');
      await first.press('Enter');
      await publicPage.getByText(/8$/).waitFor({ timeout: 5000 });
      const born = await publicPage.evaluate(() => performance.timeOrigin);
      await writeFile(island, component.replace('Counter ', 'Count ' + width + ' '));
      await publicPage.getByRole('button', { name: new RegExp('Count ' + width) }).waitFor({ timeout: 12000 });
      assert.equal(await publicPage.evaluate(() => performance.timeOrigin), born);
      assert.equal((await version())?.pid, initial.pid);
      console.log('HMR and keyboard', width);
      await context.close();
    }
  }
  const theme = join(cwd, 'packages/theme-default/src/Theme.svelte');
  await writeFile(theme, (await readFile(theme, 'utf8')) + '\n<p>SSR refresh marker</p>\n');
  let nextPid: number | undefined;
  await waitFor(async () => {
    nextPid = (await version())?.pid;
    return readyCount() > 1 && !!nextPid && nextPid !== initial.pid;
  }, 'restart after SSR edit');
  assert.ok(nextPid);
  assert.match(await (await fetch(origin + '/blog')).text(), /SSR refresh marker/);
  if (ssrPage) await ssrPage.getByText('SSR refresh marker').waitFor();
  const second = moduleCode.replace("value:'A'", "value:'B'");
  await writeFile(script, second);
  await waitFor(async () => (await version())?.value === 'B', 'restart on server source');
  const beforeMigration = await version();
  assert.notEqual(beforeMigration?.pid, nextPid);
  const sqlFile = join(mod, 'migrations/0000_notes.sql');
  // A new migration arrives after the earlier edit has already passed
  // inspection. Never restart on that unverified configuration.
  const builds = () => log.split('Built theme default@').length - 1;
  const previous = builds();
  await writeFile(theme, (await readFile(theme, 'utf8')) + '\n<p>unaccepted theme</p>\n');
  await writeFile(script, second.replace("value:'B'", "value:'C'"));
  await waitFor(() => builds() > previous, 'start a second build');
  await writeFile(sqlFile, 'CREATE TABLE dev_notes(id integer);');
  await writeFile(script, second.replace('migrations: []', `migrations:[{id:'neighbor-0000-notes',path:file('migrations/0000_notes.sql')}]`));
  await waitFor(() => log.includes('neighbor-0000-notes'), 'report a pending migration');
  assert.equal((await version())?.pid, beforeMigration?.pid);
  assert.equal((await fetch(origin + '/api/ready')).status, 200, 'a rejected build changed active files');
  assert.doesNotMatch(await (await fetch(origin + '/blog')).text(), /unaccepted theme/);
  assert.equal((await db.client`SELECT id FROM _zveno_migrations WHERE id='neighbor-0000-notes'`).length, 0);
  assert.equal((await db.client`SELECT to_regclass('dev_notes') AS relation`)[0].relation, null);
  const config = join(cwd, 'site.config.ts');
  const working = await readFile(config, 'utf8');
  await writeFile(config, 'throw Error("broken configuration");');
  cli('run', 'cms', 'module', 'unlink', 'neighbor');
  await waitFor(async () => !await version(), 'retire unlinked code while configuration is broken');
  await writeFile(config, working);
  await waitFor(async () => (await fetch(origin + '/_site/neighbor-version').catch(() => undefined))?.status === 404,
    'stop serving an unlinked module');
  const count = readyCount();
  await writeFile(script, moduleCode);
  await delay(1300);
  assert.equal(readyCount(), count);
  const failures = () => log.split('Could not apply development changes').length - 1;
  const beforeBroken = failures();
  await writeFile(script, 'throw Error("linked source is temporarily broken");');
  cli('run', 'cms', 'module', 'link', mod);
  await waitFor(() => failures() > beforeBroken, 'report the temporarily broken module');
  await writeFile(script, moduleCode);
  await waitFor(async () => (await version())?.value === 'A', 'attach a new link without starting Dev manually');
  const back = (await version())?.pid;
  await writeFile(config, working + '\n// change configuration\n');
  await waitFor(async () => {
    const current = await version();
    return !!current && current.pid !== back;
  }, 'restart on configuration edits');
  assert.equal(log.split('Seed users:').length - 1, 1);
  assert.deepEqual(errors.map(filter), []);
  await stop();
  await delay(400);
  const alive = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => undefined);
  assert.equal(alive, undefined, 'Dev child still listening after SIGTERM');
  console.log('SSR, configuration, migration notice, link, unlink and shutdown passed');
}

try { await run(); }
finally { for (const cleanup of cleanups.reverse()) await cleanup(); }
