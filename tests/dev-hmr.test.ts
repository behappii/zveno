import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

test('classifies server, theme, client and migration changes without treating generated files as code', async () => {
  const { classifyChange } = await import('../scripts/lib/dev-reload.ts');
  const root = resolve('fixture');
  const external = resolve('neighbor');
  const render = join(external, 'parts/Story.svelte');
  const inputs = {
    root, linkedRoots: [external], renderSources: [render],
    assetSources: [join(root, 'design/system/tokens.css'), join(root, 'modules/cms/assets/search.css')],
  };
  for (const [file, kind] of [
    ['site.config.ts', 'server'], ['site.locales.ts', 'server'], ['.zveno/modules.json', 'server'],
    ['packages/kernel/src/index.ts', 'server'], ['modules/blog/src/index.ts', 'server'],
    ['packages/theme-default/src/Body.svelte', 'theme'], ['packages/theme-default/assets/main.css', 'theme'],
    ['packages/theme-kit/src/RichText.svelte', 'theme'], ['packages/theme-kit/src/Picture.svelte', 'theme'],
    ['modules/blog/templates/archive.svelte', 'theme'], ['modules/blog/blocks/Callout.svelte', 'theme'],
    ['packages/admin/src/App.svelte', 'client'], ['packages/admin/src/app.css', 'client'],
    ['design/system/tokens.css', 'asset'], ['modules/cms/assets/search.css', 'asset'],
    ['modules/blog/admin/Page.svelte', 'client'], ['modules/blog/islands/Click.svelte', 'client'],
    ['modules/cms/admin/blocks/VisualBlocks.svelte', 'client'], ['modules/demo/islands/templates/Story.svelte', 'client'],
    ['modules/blog/migrations/0005_article.sql', 'migration'], ['packages/db/migrations/0001_users.sql', 'migration'],
    ['.env', undefined], ['uploads/report.ts', undefined], ['.zveno/.tmp', undefined],
    ['packages/admin/node_modules/a/index.ts', undefined], ['dist/admin/app.js', undefined],
    ['modules/blog/dist/index.js', undefined], ['themes/default/server/index.js', undefined],
  ]) assert.equal(classifyChange(inputs, resolve(root, file!)), kind, file);
  assert.equal(classifyChange(inputs, render), 'theme');
  assert.equal(classifyChange(inputs, join(external, 'admin/blocks/Screen.svelte')), 'client');
  assert.equal(classifyChange(inputs, join(external, 'src/extension.ts')), 'server');
  assert.equal(classifyChange(inputs, join(external + '-other', 'src/extension.ts')), undefined);
  const local = join(root, 'modules/site-users');
  const nested = join(external, 'nested');
  const removed = { ...inputs, unlinked: [local, nested] };
  assert.equal(classifyChange(removed, join(local, 'src/extension.ts')), undefined);
  assert.equal(classifyChange(removed, join(nested, 'src/extension.ts')), undefined);
  assert.equal(classifyChange(removed, join(external, 'src/extension.ts')), 'server');
  const child = join(nested, 'linked-again');
  assert.equal(classifyChange({ ...removed, linkedRoots: [external, child] }, join(child, 'src/extension.ts')), 'server');
});

test('the watcher coalesces rapid saves and stops watching a removed module', async t => {
  const { watchDevSources } = await import('../scripts/lib/dev-reload.ts');
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-dev-watch-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'project');
  const external = join(temp, 'neighbor');
  await mkdir(root);
  await mkdir(join(external, 'src'), { recursive: true });
  const entry = join(external, 'src/extension.ts');
  await writeFile(entry, 'a');
  const events: string[][] = [];
  const handle = watchDevSources({ root, linkedRoots: [external], renderSources: [] },
    batch => events.push(batch.map(item => item.kind)), error => assert.fail(error.message));
  t.after(() => handle.close());
  await delay(110);
  await writeFile(entry, 'b');
  await writeFile(entry, 'c');
  for (let i = 0; !events.length && i < 80; i++) await delay(50);
  assert.deepEqual(events, [['server']]);
  handle.close();
  const next = watchDevSources({ root, linkedRoots: [], renderSources: [] },
    batch => events.push(batch.map(item => item.kind)), error => assert.fail(error.message));
  t.after(() => next.close());
  await delay(110);
  await writeFile(entry, 'd');
  await writeFile(join(root, 'site.config.ts'), 'export {}');
  for (let i = 0; events.length < 2 && i < 80; i++) await delay(50);
  await delay(300);
  assert.deepEqual(events, [['server'], ['server']]);
});

test('the module CLI adds and forgets a trusted local directory without executing it', async t => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-dev-link-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const target = join(temp, 'independent module');
  await mkdir(join(target, 'src'), { recursive: true });
  await writeFile(join(target, 'src/extension.ts'), 'throw Error("do not import while linking");');
  await writeFile(join(target, 'extension.json'), JSON.stringify({
    formatVersion: 1, kind: 'module', publisher: 'local', name: 'neighbor', version: '1.0.0',
    requires: { core: '^0.1.0', moduleKit: '^0.1.0' }, dependencies: {}, optionalDependencies: {},
    entrypoints: { server: 'server/index.js' }, capabilities: [], migrations: [], locales: [],
  }));
  const cli = join(temp, 'scripts/cms.mjs');
  await mkdir(join(temp, 'scripts'));
  await symlink(resolve('scripts/lib'), join(temp, 'scripts/lib'), 'dir');
  await copyFile(resolve('scripts/cms.mjs'), cli);
  await writeFile(join(temp, 'site.config.ts'), 'export const siteConfig = {modules:[]};');
  function invoke(...args: string[]) {
    const run = spawnSync(process.execPath, ['--no-env-file', '--no-install', cli, 'module', ...args], {
      env: { PATH: process.env.PATH }, cwd: temp, encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  }
  assert.match(invoke('link', target), /linked neighbor/i);
  await rm(target, { recursive: true });
  await writeFile(join(temp, 'site.config.ts'), 'throw Error("broken site");');
  assert.match(invoke('unlink', 'neighbor'), /unlinked neighbor/i);
});

test('keeps new input while preparing the replacement and while stopping the old process', async () => {
  const { queueChanges } = await import('../scripts/lib/dev-reload.ts');
  const results: string[] = [];
  let pass = 0;
  let wake!: () => void;
  const done = new Promise<void>(ok => { wake = ok; });
  const queue = queueChanges(async (batch, stale) => {
    pass++;
    if (pass === 1) queue.push([{ kind: 'theme', path: 'body.svelte' }]);
    if (pass === 2) queue.push([{ kind: 'migration', path: 'notes.sql' }]);
    await delay(15);
    if (!stale()) {
      results.push(batch.map(change => change.kind).sort().join(','));
      wake();
    }
  }, error => assert.fail(String(error)), 2);
  queue.push([{ kind: 'server', path: 'site.config.ts' }]);
  try {
    await Promise.race([done, delay(1200, false, { ref: false })]);
    assert.deepEqual(results, ['migration,server,theme']);
  } finally { await queue.close(); }
});

test('bounds a stalled Dev shutdown both for a restart and an interrupt', async () => {
  const { devProcess } = await import('../scripts/lib/dev-process.ts');
  for (const restart of [true, false]) {
    const controller = new AbortController();
    const task = devProcess(process.execPath, ['--no-env-file', '-e',
      "process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 250)"],
      { env: { PATH: process.env.PATH }, step: 'server', signal: controller.signal, ipc: true, graceMs: 200 });
    try {
      await once(task.child, 'message');
      if (restart) task.stop();
      else controller.abort();
      await task.finished;
      assert.equal(task.child.signalCode, 'SIGKILL');
    } finally { if (task.child.signalCode === null) task.child.kill('SIGKILL'); }
  }
});

test('retry a failed server build after a client fix, without spinning', async () => {
  const { queueChanges } = await import('../scripts/lib/dev-reload.ts');
  const results: string[] = [];
  let failed = false;
  const queue = queueChanges(async batch => {
    results.push(batch.map(change => change.kind).sort().join(','));
    if (!failed) throw new Error('bad island');
  }, () => { failed = true; }, 5);
  try {
    queue.push([{ kind: 'server', path: 'modules.json' }]);
    while (!failed) await delay(5);
    await delay(60);
    assert.deepEqual(results, ['server']);
    queue.push([{ kind: 'client', path: 'repaired.svelte' }]);
    for (let i = 0; i < 50 && results.length < 2; i++) await delay(10);
    assert.deepEqual(results, ['server', 'client,server']);
  } finally { await queue.close(); }
});

test('a failed Dev command leaves no process in the group it started', { skip: process.platform === 'win32' }, async () => {
  const { devProcess } = await import('../scripts/lib/dev-process.ts');
  const grandchild = "process.on('SIGTERM', () => {}); process.send('ready'); setTimeout(() => process.exit(0), 4000)";
  const leader = `import { spawn } from 'node:child_process';
    const child = spawn(process.execPath, ['--no-env-file', '-e', ${JSON.stringify(grandchild)}],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    child.on('message', () => { process.send(child.pid); setTimeout(() => process.exit(1), 100); });`;
  const task = devProcess(process.execPath, ['--no-env-file', '-e', leader], {
    env: { PATH: process.env.PATH }, step: 'server', signal: new AbortController().signal, ipc: true,
  });
  const [pid] = await once(task.child, 'message');
  assert.ok(Number.isInteger(pid) && pid > 1);
  await assert.rejects(task.finished, /server failed/);
  const alive = () => {
    try { process.kill(pid, 0); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; }
  };
  for (let i = 0; i < 60 && alive(); i++) await delay(15);
  assert.equal(alive(), false);
});
