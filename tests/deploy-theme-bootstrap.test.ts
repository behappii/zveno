import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { startupThemes } from '../packages/kernel/src/themes/bootstrap.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';

const manifest = themeManifestSchema.parse(JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8')));

async function writeTheme(dir: string, name: string, version: string, content: string) {
  await mkdir(join(dir, 'server'), { recursive: true });
  await mkdir(join(dir, 'assets'), { recursive: true });
  const data = { ...structuredClone(manifest), name, version };
  await writeFile(join(dir, 'theme.json'), JSON.stringify(data));
  await writeFile(join(dir, 'server/index.js'), 'export function render() { return { head: "", body: "ok" }; }');
  await writeFile(join(dir, 'assets/probe.css'), content);
  return data;
}

async function setup(t: TestContext) {
  const workspace = await mkdtemp(join(tmpdir(), 'zveno-deploy-theme-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const root = join(workspace, 'volume');
  const builtinDir = join(workspace, 'image');
  const store = new MemoryThemeStore();
  await mkdir(root);
  await writeTheme(builtinDir, 'default', '7.0.0', 'from image');
  function makeHost() {
    const deps = { root, builtinDir, store, requiredTemplates: manifest.templates, log: { error() {} } };
    const host = new ThemeHost(deps);
    t.after(() => host.close());
    return host;
  }
  return { root, builtinDir, store, makeHost };
}

test('a blank installation seeds the packaged Default and preserves it when the image changes', async (t) => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const first = makeHost();
  await first.init();
  assert.equal(first.active().version, '7.0.0');
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'default' });
  assert.equal(await readFile(join(root, 'default/7.0.0/assets/probe.css'), 'utf8'), 'from image');
  await first.close();
  await writeTheme(builtinDir, 'default', '7.1.0', 'new image');
  const second = makeHost();
  await second.init();
  assert.equal(second.active().version, '7.0.0');
  assert.equal(await readFile(join(root, 'default/7.0.0/assets/probe.css'), 'utf8'), 'from image');
  await assert.rejects(access(join(root, 'default/7.1.0')), { code: 'ENOENT' });
});

test('the first registry write can resume from a complete copied Default', async (t) => {
  const { root, store, makeHost } = await setup(t);
  await writeTheme(join(root, 'default/7.0.0'), 'default', '7.0.0', 'already copied');
  await makeHost().init();
  assert.equal((await store.get('default'))?.version, '7.0.0');
  assert.equal(await readFile(join(root, 'default/7.0.0/assets/probe.css'), 'utf8'), 'already copied');
});

for (const active of ['plain', 'default']) {
  test(`a missing registered theme stops managed startup with ${active} active`, async (t) => {
    const { root, store, makeHost } = await setup(t);
    const data = await writeTheme(join(root, 'default/7.0.0'), 'default', '7.0.0', 'installed');
    await store.upsert({ name: 'default', version: '7.0.0', manifest: data, installedAt: new Date() });
    await store.upsert({ name: 'plain', version: '7.1.0', manifest: { ...data, name: 'plain', version: '7.1.0' }, installedAt: new Date() });
    await store.setSetting('theme.active', { name: active });
    await assert.rejects(() => makeHost().init(), /plain.*7\.1\.0/);
    assert.deepEqual(await store.getSetting('theme.active'), { name: active });
    assert.equal((await store.list()).length, 2);
  });
}

test('a theme catalogue without its database cannot be silently reinitialized', async (t) => {
  const { root, store, makeHost } = await setup(t);
  await writeTheme(join(root, 'default/7.0.0'), 'default', '7.0.0', 'installed');
  await writeTheme(join(root, 'plain/7.1.0'), 'plain', '7.1.0', 'installed');
  await assert.rejects(() => makeHost().init());
  assert.deepEqual(await store.list(), []);
  assert.equal(await readFile(join(root, 'plain/7.1.0/assets/probe.css'), 'utf8'), 'installed');
});

test('a pinned cold start uses the image directly and unpinning restores managed startup', async (t) => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const env = readRuntimeEnv({ THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin' });
  const config = await startupThemes(env);
  const host = new ThemeHost({ ...config, store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  assert.equal(host.active().assetsDir, join(builtinDir, 'assets'));
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.getSetting('theme.active'), null);
  await assert.rejects(access(join(root, 'default')), { code: 'ENOENT' });
  await host.saveSettings('default', { accent: '#ABCDEF' });
  await host.close();
  const managed = makeHost();
  await managed.init();
  assert.equal(managed.active().assetsDir, join(root, 'default/7.0.0/assets'));
  assert.equal((await managed.getSettings('default')).values.accent, '#ABCDEF');
});

test('pin ignores the registry at startup, preserves logos and restores the previous selection on rollback', async (t) => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const older = join(root, 'plain/1.0.0');
  const managedManifest = await writeTheme(older, 'plain', '1.0.0', 'from volume');
  const marker = join(root, 'loaded');
  await writeFile(join(older, 'server/index.js'),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, "loaded"); export function render(){return {head:"",body:"ok"}}`);
  await store.upsert({ name: 'plain', version: '1.0.0', manifest: managedManifest, installedAt: new Date() });
  await store.setSetting('theme.active', { name: 'plain' });
  await store.setSetting('theme.settings.plain', { logo: { kind: 'media', id: 42 } });
  await store.setSetting('theme.settings.default', { logo: { kind: 'media', id: 43 } });
  const config = await startupThemes(readRuntimeEnv({
    THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin',
  }));
  const host = new ThemeHost({ ...config, store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  assert.deepEqual((await host.list()).map(theme => theme.name), ['default']);
  assert.equal(host.loaded('plain'), null);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  assert.equal((await host.mediaUsage(42)).length, 1);
  assert.equal((await host.mediaUsage(43)).length, 1);
  await assert.rejects(host.activate('plain'), { status: 403 });
  await assert.rejects(host.remove('plain'), { status: 403 });
  await assert.rejects(host.install(Buffer.alloc(0)), { status: 403 });
  await host.close();
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'plain' });
  const managed = makeHost();
  await managed.init();
  assert.equal(managed.active().name, 'plain');
  assert.equal(await readFile(marker, 'utf8'), 'loaded');
});

test('a broken pinned bundle fails startup instead of falling back to the volume', async (t) => {
  const { root, builtinDir } = await setup(t);
  await writeTheme(join(root, 'default/1.0.0'), 'default', '1.0.0', 'volume');
  await rm(join(builtinDir, 'server/index.js'));
  const env = readRuntimeEnv({ THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin' });
  await assert.rejects(() => startupThemes(env), { code: 'ENOENT' });
});

test('saving pinned settings keeps colors and logos used only by the installed version of the same theme', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const installed = join(root, 'default/6.0.0');
  const older = await writeTheme(installed, 'default', '6.0.0', 'old');
  older.settings.secondary = older.settings.logo;
  older.settings.badge = older.settings.logo;
  older.settings.otherAccent = older.settings.accent;
  await writeFile(join(installed, 'theme.json'), JSON.stringify(older));
  await store.upsert({ name: 'default', version: '6.0.0', manifest: older, installedAt: new Date() });
  const saved = {
    otherAccent: '#765432',
    secondary: { kind: 'media', id: 21 },
    badge: { kind: 'svg', key: 'theme-logos/default/legacy.svg', width: 10, height: 10 },
  };
  await store.setSetting('theme.settings.default', saved);
  const config = await startupThemes(readRuntimeEnv({
    THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin',
  }));
  const host = new ThemeHost({ ...config, store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  await host.saveSettings('default', { accent: '#ABCDEF' });
  assert.deepEqual(await store.getSetting('theme.settings.default'), { ...saved, accent: '#ABCDEF', $pinned: ['accent'] });
  assert.equal((await host.mediaUsage(21)).length, 1);
  await host.close();
  const managed = makeHost();
  await managed.init();
  assert.equal(managed.active().version, '6.0.0');
  assert.equal((await managed.getSettings('default')).values.otherAccent, '#765432');
  assert.equal((await managed.mediaUsage(21)).length, 1);
});

test('switching pins and restoring the registry protects saved media until the original pin removes its logo', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const custom = join(root, '..', 'custom');
  await writeTheme(custom, 'custom', '1.0.0', 'custom');
  async function pin(directory: string) {
    const config = await startupThemes(readRuntimeEnv({
      THEMES_DIR: root, BUILTIN_THEME_DIR: directory, THEME_PIN: 'builtin',
    }));
    const host = new ThemeHost({
      ...config, store, requiredTemplates: manifest.templates, log: { error() {} },
      media: { exists: async () => new Set([27]), resolve: async () => new Map() },
    });
    t.after(() => host.close());
    await host.init();
    return host;
  }
  const first = await pin(custom);
  const logo = { kind: 'media', id: 27 };
  await first.saveSettings('custom', { logo });
  await first.close();
  const other = await pin(builtinDir);
  assert.deepEqual(await other.mediaUsage(27), [{ label: 'Логотип темы custom' }]);
  await other.close();
  const managed = makeHost();
  await managed.init();
  assert.equal((await managed.mediaUsage(27)).length, 1);
  await managed.close();
  const restored = await pin(custom);
  assert.deepEqual((await restored.getSettings('custom')).values.logo, logo);
  await restored.saveSettings('custom', { logo: null });
  assert.deepEqual(await restored.mediaUsage(27), []);
});

test('a pinned-only logo survives changes to the installed theme with the same name', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const dir = join(root, 'default/6.0.0');
  const installed = await writeTheme(dir, 'default', '6.0.0', 'installed');
  delete installed.settings.logo;
  await writeFile(join(dir, 'theme.json'), JSON.stringify(installed));
  await store.upsert({ name: 'default', version: '6.0.0', manifest: installed, installedAt: new Date() });
  const config = await startupThemes(readRuntimeEnv({
    THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin',
  }));
  const pin = async () => {
    const host = new ThemeHost({
      ...config, store, requiredTemplates: manifest.templates, log: { error() {} },
      media: { exists: async () => new Set([42]), resolve: async () => new Map() },
    });
    t.after(() => host.close());
    await host.init();
    return host;
  };
  const first = await pin();
  const logo = { kind: 'media', id: 42 };
  await first.saveSettings('default', { logo });
  await first.close();
  const managed = makeHost();
  await managed.init();
  assert.equal((await managed.mediaUsage(42)).length, 1);
  await managed.saveSettings('default', { accent: '#ABCDEF' });
  assert.equal((await managed.mediaUsage(42)).length, 1);
  await managed.close();
  const restored = await pin();
  assert.deepEqual((await restored.getSettings('default')).values, { accent: '#ABCDEF', logo });
  await restored.saveSettings('default', { logo: null });
  assert.deepEqual(await restored.mediaUsage(42), []);
});

test('a shared pinned logo stays in use when a later installed version drops the field', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const initial = makeHost();
  await initial.init();
  await initial.close();
  await store.setSetting('theme.settings.default', { logo: { kind: 'media', id: 42 } });
  const config = await startupThemes(readRuntimeEnv({
    THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin',
  }));
  const host = new ThemeHost({
    ...config, store, requiredTemplates: manifest.templates, log: { error() {} },
    media: { exists: async () => new Set([42]), resolve: async () => new Map() },
  });
  t.after(() => host.close());
  await host.init();
  await host.saveSettings('default', { accent: '#654321' });
  await host.close();
  const dir = join(root, 'default/8.0.0');
  const next = await writeTheme(dir, 'default', '8.0.0', 'upgrade');
  delete next.settings.logo;
  await writeFile(join(dir, 'theme.json'), JSON.stringify(next));
  await store.upsert({ name: next.name, version: next.version, manifest: next, installedAt: new Date() });
  const managed = makeHost();
  await managed.init();
  assert.equal((await managed.mediaUsage(42)).length, 1);
  await managed.saveSettings('default', { accent: '#ABCDEF' });
  assert.equal((await managed.mediaUsage(42)).length, 1);
});

test('a pinned color field cannot silently replace an installed logo under the same key', async t => {
  const { root, builtinDir, store } = await setup(t);
  const older = await writeTheme(join(root, 'default/6.0.0'), 'default', '6.0.0', 'old');
  older.settings.accent = older.settings.logo;
  await store.upsert({ name: 'default', version: '6.0.0', manifest: older, installedAt: new Date() });
  const saved = { accent: { kind: 'media', id: 21 } };
  await store.setSetting('theme.settings.default', saved);
  const config = await startupThemes(readRuntimeEnv({
    THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, THEME_PIN: 'builtin',
  }));
  const host = new ThemeHost({ ...config, store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  await assert.rejects(() => host.saveSettings('default', { accent: '#ABCDEF' }), { status: 409 });
  assert.deepEqual(await store.getSetting('theme.settings.default'), saved);
  assert.equal((await host.mediaUsage(21)).length, 1);
});

test('a local dev build refreshes the matching Default renderer without overwriting installed assets', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const first = makeHost();
  await first.init();
  await first.close();
  const installed = join(root, 'default/7.0.0/assets/probe.css');
  await writeFile(installed, 'installed locally');
  await writeTheme(builtinDir, 'default', '7.0.0', 'edited in sources');
  await writeFile(join(builtinDir, 'server/index.js'), 'export function render() { return { head: "", body: "edited" }; }');
  const env = readRuntimeEnv({ THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir, NODE_ENV: 'development' });
  const dev = new ThemeHost({ ...await startupThemes(env, true), store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => dev.close());
  await dev.init();
  assert.equal(await readFile(join(dev.active().assetsDir, 'probe.css'), 'utf8'), 'edited in sources');
  const render = await dev.publicThemes().forRequest({} as never);
  assert.equal((await render.render('cms/page', {})).body, 'edited');
  assert.equal(await readFile(installed, 'utf8'), 'installed locally');
  const production = await startupThemes({ ...env, production: true }, true);
  assert.ok(!('devDefault' in production && production.devDefault));
});

test('dev keeps the installed Default when the local settings schema differs', async t => {
  const { root, builtinDir, store, makeHost } = await setup(t);
  const first = makeHost();
  await first.init();
  await first.close();
  const path = join(builtinDir, 'theme.json');
  const changed = JSON.parse(await readFile(path, 'utf8'));
  changed.settings = {};
  await writeFile(path, JSON.stringify(changed));
  const env = readRuntimeEnv({ THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir });
  const dev = new ThemeHost({ ...await startupThemes(env, true), store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => dev.close());
  await dev.init();
  assert.deepEqual(dev.active().manifest.settings, manifest.settings);
});

test('a live development renderer never masks a broken persistent Default on recovery', async t => {
  const { root, builtinDir, store } = await setup(t);
  const target = join(root, 'default/7.0.0');
  await writeTheme(target, 'default', '7.0.0', 'old');
  await writeFile(join(target, 'server/index.js'), 'export function render() { throw Error("broken static copy"); }');
  const config = await startupThemes(readRuntimeEnv({ THEMES_DIR: root, BUILTIN_THEME_DIR: builtinDir }), true);
  const host = new ThemeHost({ ...config, store, requiredTemplates: manifest.templates, log: { error() {} } });
  t.after(() => host.close());
  await assert.rejects(() => host.init(), /Восстановите базу/);
  assert.deepEqual(await store.list(), []);
});
