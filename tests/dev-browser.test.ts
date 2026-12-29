import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import WebSocket from 'ws';
import type { SiteConfig } from '@zveno/module-kit';
import { registerAdmin } from '../packages/kernel/src/admin-static.ts';
import { registerIslands } from '../packages/kernel/src/islands.ts';
import { buildIslands } from '../scripts/build-islands.ts';
import { startDevBrowser } from '../scripts/lib/dev-browser.ts';

const publicOrigin = 'http://127.0.0.1:3000';
const site: SiteConfig = { name: 'Test', locales: ['ru'], defaultLocale: 'ru', modules: [], coreMigrations: [] };

async function checkListener(origin: string, client: string) {
  const status = await new Promise<number | undefined>((resolve, reject) => {
    httpGet(origin + '/@vite/client', { headers: { Host: 'wrong.example', Origin: publicOrigin } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 403);
  // A valid Vite token alone must not authorize another origin to receive updates.
  const token = client.match(/const wsToken = "([^"]+)";/)?.[1];
  assert.ok(token);
  for (const [page, allowed] of [[publicOrigin, true], ['http://wrong.example', false]] as const) {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/?token=' + token, 'vite-hmr', { headers: { origin: page } });
    try {
      const open = once(socket, 'open', { signal: AbortSignal.timeout(1500) });
      if (allowed) await open;
      else await assert.rejects(open, error => error instanceof Error && error.name !== 'AbortError');
    } finally { socket.terminate(); }
  }
}

test('dev browser falls back to the built files outside local HTTP development', async () => {
  for (const [host, origin] of [
    ['0.0.0.0', publicOrigin], ['::', publicOrigin], ['example.org', publicOrigin],
    ['127.0.0.1', 'https://localhost'], ['localhost', 'http://example.org'],
  ]) {
    const browser = await startDevBrowser({ host, publicOrigin: origin, site, linkedRoots: [] });
    await browser?.close();
    assert.equal(browser, undefined);
  }
});

test('local Vite serves the real admin registry and declared island entries with restricted access', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'zveno-browser-'));
  const linked = join(root, 'linked module');
  const islandsDir = join(root, 'islands');
  const component = join(linked, 'Counter.svelte');
  const modules = [{ name: 'demo', version: '1.0.0', islands: { counter: component } }];
  const app = Fastify();
  let browser: Awaited<ReturnType<typeof startDevBrowser>>;
  try {
    await mkdir(linked);
    await writeFile(component, '<button>Counter</button><style>button { color: red }</style>');
    await writeFile(join(root, 'index.html'), '<title>Built admin</title>');
    await buildIslands(modules, islandsDir, site.locales, linked);
    await writeFile(join(root, 'private.ts'), 'export const secret = "OUTSIDE";');
    await symlink(join(root, 'private.ts'), join(linked, 'alias.ts'));
    browser = await startDevBrowser({
      host: '127.0.0.1', publicOrigin, site: { ...site, modules }, linkedRoots: [linked], islandsDir,
    });
    assert.ok(browser);
    const { origin } = browser;
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    browser.configureServer(app);
    registerAdmin(app, root, { imageSources: ['https://images.example.org'] });
    const islands = await registerIslands(app, modules, islandsDir);
    const island = islands('demo').render('counter', {}, '<button>SSR</button>');
    app.get('/', async (_, reply) => reply.type('text/html').send(`<html><head>${island.head}</head><body>${island.body}</body></html>`));
    app.get('/private', async (_, reply) => reply.header('Content-Security-Policy', "default-src 'self'")
      .type('text/html').send(`<html><head>${island.head}</head><body>${island.body}</body></html>`));
    app.get('/themes/:name/:version/assets/*', async (_, reply) => reply.type('text/css').send('@import url("./tokens.css");'));
    assert.throws(() => islands('demo').render('other', {}, ''), /not declared/);

    const admin = await app.inject('/admin/login');
    assert.equal(admin.statusCode, 200);
    const policy = String(admin.headers['content-security-policy']);
    const nonce = admin.body.match(/<meta property="csp-nonce" nonce="([^"]+)"/)?.[1];
    assert.ok(nonce);
    assert.ok(policy.includes(`style-src 'self' 'nonce-${nonce}'`));
    assert.ok(policy.includes(`script-src 'self' ${origin}`));
    assert.ok(policy.includes(origin.replace('http:', 'ws:')));
    assert.ok(policy.includes('https://images.example.org'));
    assert.doesNotMatch(policy, /unsafe-|\*/);
    assert.ok(admin.body.includes(`src="${origin}/@vite/client"`));
    assert.ok(admin.body.includes(`src="${origin}/src/main.ts"`));
    assert.ok(admin.body.includes('/_site/__zveno-dev/reload.js'));
    assert.doesNotMatch(admin.body, /<script(?![^>]*\bsrc=)|\sstyle=/);
    assert.ok(!(await app.inject('/admin')).body.includes(nonce));
    assert.equal((await app.inject('/admin/cms/site')).statusCode, 302);
    const page = await app.inject('/');
    assert.match(page.body, /<button>SSR<\/button>/);
    const entry = page.body.match(/<script type="module" src="([^"]+demo\.counter[^"]*)"/)?.[1];
    assert.ok(entry && entry.startsWith(origin + '/'));
    assert.doesNotMatch(page.body, /src="\/_site\/islands\//);
    assert.ok(page.body.includes('/_site/__zveno-dev/reload.js'));
    const version = await app.inject('/_site/__zveno-dev/version');
    assert.equal(version.headers['cache-control'], 'no-store');
    assert.ok((await app.inject('/_site/__zveno-dev/reload.js')).body.includes(version.json().server));
    browser.refreshCSS();
    const refreshed = (await app.inject('/_site/__zveno-dev/version')).json();
    assert.equal(refreshed.server, version.json().server);
    assert.notEqual(refreshed.css, version.json().css);
    const style = await app.inject('/themes/test/1/assets/theme.css');
    assert.equal(style.headers['cache-control'], 'no-store');
    const strict = await app.inject('/private');
    assert.equal(strict.headers['content-security-policy'], "default-src 'self'");
    assert.doesNotMatch(strict.body, /__zveno-dev|127\.0\.0\.1|<noscript>/);
    const css = strict.body.match(/href="(\/_site\/islands\/[^"]+\.css)"/)?.[1];
    const script = strict.body.match(/src="(\/_site\/islands\/[^"]+\.js)"/)?.[1];
    assert.ok(css && script);
    assert.ok(page.body.includes(`<noscript><link rel="stylesheet" href="${css}"></noscript>`));
    assert.equal((await app.inject(script)).statusCode, 200);
    assert.match((await app.inject(css)).body, /color:red/);

    const get = (url: string, originHeader = publicOrigin) =>
      fetch(new URL(url, origin), { headers: { Origin: originHeader } });
    const main = await get('/src/main.ts');
    assert.equal(main.status, 200);
    assert.equal(main.headers.get('access-control-allow-origin'), publicOrigin);
    assert.match(await main.text(), /App\.svelte/);
    assert.match(await (await get('/@id/__x00__virtual:zveno-admin')).text(), /menuGroups/);
    const hydrate = await get(entry);
    assert.equal(hydrate.status, 200);
    const source = await hydrate.text();
    assert.match(source, /hydrateIsland\("demo.counter"/);
    const url = source.match(/from "([^"]+Counter\.svelte)"/)?.[1];
    assert.ok(url);
    assert.match(await (await get(url)).text(), /import\.meta\.hot/);
    assert.equal((await get('/@vite/client', 'https://example.org')).status, 403);
    assert.equal((await fetch(origin + '/@vite/client')).status, 403);
    await checkListener(origin, await (await get('/@vite/client')).text());
    await writeFile(join(linked, 'image.svg'), '<svg/>');
    await writeFile(join(root, 'outside.svg'), '<svg/>');
    await symlink(join(root, 'outside.svg'), join(linked, 'alias.svg'));
    assert.equal((await get('/@fs/' + join(linked, 'image.svg'))).status, 200);
    assert.equal((await get('/@fs/' + join(linked, 'alias.svg'))).status, 403);
    for (const file of ['.env.local', '.git/config', '.zveno/modules.json', 'data/settings.json', 'credentials.json',
      'sign.pem', 'src/server.ts', 'password.txt', 'keys/release.json', '.git/image.svg', 'data/private.svg']) {
      await mkdir(join(linked, file, '..'), { recursive: true });
      await writeFile(join(linked, file), 'SENSITIVE');
      assert.equal((await get('/@fs/' + join(linked, file) + '?raw')).status, 403, file);
    }
    for (const file of [join(root, 'private.ts'), join(linked, 'alias.ts')]) {
      assert.equal((await get('/@fs/' + file)).status, 403, file);
    }
  } finally {
    await app.close();
    await browser?.close();
    await rm(root, { force: true, recursive: true });
  }
  await assert.rejects(fetch(browser.origin + '/@vite/client'));
});
