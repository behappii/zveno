import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type { Database } from '@zveno/db';
import type { ModuleDefinition } from '@zveno/module-kit';
import { createApp, type CreateAppOptions } from '../packages/kernel/src/index.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { csrfTokenFor, hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { zip } from './helpers/zip.ts';

const empty = { name: 'Empty', modules: [], locales: ['ru'], defaultLocale: 'ru', coreMigrations: [] };
const pages: ModuleDefinition = { name: 'pages', version: '1.0.0', templates: { page: 'page.svelte' }, public() {} };
const manifest = {
  name: 'default', version: '1.0.0', label: 'Default', description: 'Readiness fixture',
  templates: ['pages/page'], settings: {}, blocks: [],
};
const code = 'export function render() { return { head: "", body: "ok" }; }';

async function setup(t: TestContext, execute: () => Promise<void>, modules: ModuleDefinition[] = [], options: CreateAppOptions = {}) {
  const authStore = new MemoryAuthStore();
  authStore.findSession = async () => { throw new Error('probes must not access the session'); };
  const { app } = await createApp({ ...empty, modules }, {
    logger: false, adminDir: null, authStore,
    database: { db: { execute } as unknown as Database, close: async () => {} }, ...options,
  });
  t.after(() => app.close());
  return app;
}

async function theme(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-ready-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const dir = join(root, manifest.name, manifest.version);
  await mkdir(join(dir, 'server'), { recursive: true });
  await writeFile(join(dir, 'theme.json'), JSON.stringify(manifest));
  const entry = join(dir, 'server/index.js');
  await writeFile(entry, code);
  return { root, dir, entry, store: new MemoryThemeStore() };
}

async function ready(app: FastifyInstance, ok: boolean, headers = {}) {
  const response = await app.inject({ url: '/api/ready', headers });
  assert.equal(response.statusCode, ok ? 200 : 503, response.body);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(response.json(), { ok });
}

test('Empty stays live while the database is down and recovers readiness without restarting', async t => {
  let online = true;
  let queries = 0;
  const app = await setup(t, async () => {
    queries++;
    if (!online) throw new Error('postgres://secret@database/private');
  });
  await ready(app, true);
  online = false;
  await ready(app, false);
  const headers = { cookie: 'zveno_session=unused; zveno_theme_preview=unused' };
  const health = await app.inject({ url: '/api/health', headers });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { ok: true, service: 'zveno-kernel', modules: [] });
  assert.equal(queries, 2);
  await ready(app, false, headers);
  online = true;
  await ready(app, true, headers);
  assert.equal(queries, 4);
});

test('a stalled query has a shared deadline and cannot accumulate more work after timeout', async t => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let queries = 0;
  const app = await setup(t, async () => { if (++queries === 1) await blocked; });
  const start = performance.now();
  await Promise.all(Array.from({ length: 10 }, () => ready(app, false)));
  await ready(app, false);
  assert.ok(performance.now() - start < 2800, 'must fit inside the Compose timeout');
  assert.equal(queries, 1);
  release();
  await setImmediate();
  await ready(app, true);
  assert.equal(queries, 2);
});

test('a public module needs a renderer and can use injected public services without a ThemeHost', async t => {
  const missing = await setup(t, async () => {}, [pages]);
  await ready(missing, false);
  assert.deepEqual((await missing.inject('/api/health')).json().modules, ['pages@1.0.0']);
  const templatesOnly = await setup(t, async () => {}, [{ ...pages, public: undefined }]);
  await ready(templatesOnly, false);
  const injected = await setup(t, async () => {}, [pages], {
    public: { assetBase: '/static', render: () => ({ head: '', body: 'ok' }) },
  });
  await ready(injected, true);
});

test('injected public services must support every required template and render its site samples', async t => {
  const module = {
    ...pages, templateSamples: { page: () => ({ entry: null, settings: { title: 'Sample page' } }) },
  };
  let supported = false;
  let broken = true;
  let renders = 0;
  const app = await setup(t, async () => {}, [module], {
    public: {
      assetBase: '/static',
      supports: name => supported && name === 'pages/page',
      render(name, props) {
        renders++;
        if (broken) throw new Error('private renderer error');
        assert.equal(name, 'pages/page');
        assert.deepEqual((props as { settings: unknown }).settings, { title: 'Sample page' });
        return { head: '', body: 'ok' };
      },
    },
  });
  await ready(app, false);
  assert.equal(renders, 0);
  supported = true;
  await ready(app, false);
  assert.equal(renders, 1);
  broken = false;
  await ready(app, true);
  assert.equal(renders, 2);
});

for (const pinned of [false, true]) {
  test(`readiness detects missing and changed files of a ${pinned ? 'pinned' : 'managed'} theme`, async t => {
    const { root, dir, entry, store } = await theme(t);
    const fixed = pinned ? await loadTheme('default', manifest.version, root) : undefined;
    const app = await setup(t, async () => {}, [pages], { themes: { root, store, fixed } });
    await ready(app, true, { cookie: 'zveno_session=unused; zveno_theme_preview=default' });
    await rename(entry, entry + '.bak');
    await ready(app, false);
    await rename(entry + '.bak', entry);
    await ready(app, true);
    await writeFile(entry, code.replace('ok', 'no'));
    await ready(app, false);
    await writeFile(entry, code);
    await ready(app, true);
    await writeFile(join(dir, 'theme.json'), '{}');
    await ready(app, false);
    assert.equal((await app.inject('/api/health')).statusCode, 200);
    await writeFile(join(dir, 'theme.json'), JSON.stringify(manifest));
    await ready(app, true);
  });
}

test('a public site cannot silently replace a missing active theme with Default on cold start', async t => {
  const { root, store } = await theme(t);
  const record = { name: manifest.name, version: manifest.version, manifest, installedAt: new Date() };
  await store.upsert(record);
  await store.setSetting('theme.active', { name: 'lost' });
  await assert.rejects(setup(t, async () => {}, [pages], { themes: { root, store } }), /lost/);
  await store.upsert({ ...record, name: 'lost', manifest: { ...manifest, name: 'lost' } });
  await assert.rejects(setup(t, async () => {}, [pages], { themes: { root, store } }), /lost/);
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'lost' });
});

test('readiness follows theme activation and replacement without depending on inactive bundles', async t => {
  const { root, store, entry } = await theme(t);
  const host = new ThemeHost({ root, store, requireActive: true, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  const bundle = (version: string) => zip([
    { name: 'theme.json', data: JSON.stringify({ ...manifest, name: 'next', version }) },
    { name: 'server/index.js', data: code },
  ]);
  await host.install(bundle('1.0.0'));
  await host.activate('next');
  await writeFile(entry, '');
  assert.equal(await host.ready(), true);
  await host.install(bundle('2.0.0'));
  assert.equal(await host.ready(), true);
  await writeFile(join(root, 'next/2.0.0/server/index.js'), '');
  assert.equal(await host.ready(), false);
});

test('activation rechecks files before changing the selection, even with a working loaded renderer', async t => {
  const { root, store, entry } = await theme(t);
  const host = new ThemeHost({ root, store, requireActive: true, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  await host.install(zip([
    { name: 'theme.json', data: JSON.stringify({ ...manifest, name: 'next' }) },
    { name: 'server/index.js', data: code },
  ]));
  await host.activate('next');
  await rename(entry, entry + '.bak');
  await assert.rejects(host.activate('default'), { status: 400 });
  assert.equal(host.active().name, 'next');
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'next' });
  assert.equal(await host.ready(), true);
  await rename(entry + '.bak', entry);
  await host.activate('default');
  assert.equal(host.active().name, 'default');
});

test('an unfinished probe cannot block another theme or a successful reactivation', async t => {
  const { root, store, dir, entry } = await theme(t);
  const devDefault = await loadTheme('default', manifest.version, root);
  const next = join(root, 'next', manifest.version);
  await cp(dir, next, { recursive: true });
  await writeFile(join(next, 'theme.json'), JSON.stringify({ ...manifest, name: 'next' }));
  for (const name of ['default', 'next']) {
    await store.upsert({ name, version: manifest.version, manifest: { ...manifest, name }, installedAt: new Date() });
  }
  const authStore = new MemoryAuthStore();
  const admin = { id: 1, role: 'admin' as const, email: 'admin@example.test', passwordHash: null };
  authStore.users.push(admin);
  const token = 'admin-token';
  await authStore.createSession({
    tokenHash: hashSessionToken(token), createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000),
  }, admin);
  const app = await setup(t, async () => {}, [pages], { themes: { root, store, devDefault }, authStore });
  const render = devDefault.render;
  let renders = 0;
  devDefault.render = (...args) => ++renders === 1 ? new Promise<never>(() => {}) : render(...args);
  await ready(app, false);
  await ready(app, false);
  assert.equal(renders, 1);
  async function activate(name: string) {
    const result = await app.inject({
      method: 'POST', url: `/api/themes/${name}/activate`,
      headers: { origin: 'http://127.0.0.1:3000', cookie: `zveno_session=${token}`, 'x-csrf-token': csrfTokenFor(token) },
    });
    assert.equal(result.statusCode, 200, result.body);
    await ready(app, true);
  }
  await activate('next');
  assert.equal(renders, 1);
  await activate('default');
  await writeFile(entry, code.replace('ok', 'no'));
  await ready(app, false);
});

test('a stalled active renderer loses readiness and can recover', async t => {
  const { root, store } = await theme(t);
  const fixed = await loadTheme('default', manifest.version, root);
  const app = await setup(t, async () => {}, [pages], { themes: { root, store, fixed } });
  const render = fixed.render;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let renders = 0;
  fixed.render = async () => { renders++; await blocked; throw new Error('private theme path'); };
  const start = performance.now();
  await ready(app, false);
  await ready(app, false);
  assert.ok(performance.now() - start < 2800);
  assert.equal(renders, 1);
  fixed.render = render;
  release();
  await setImmediate();
  await ready(app, true);
});

test('Compose waits for application readiness', async () => {
  const compose = await readFile('compose.deploy.yml', 'utf8');
  assert.match(compose, /fetch\('http:\/\/127\.0\.0\.1:3000\/api\/ready'\)/);
});
