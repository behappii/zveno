import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';

const manifest = themeManifestSchema.parse(JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8')));

async function writeTheme(dir: string, name: string, version: string, content: string) {
  await mkdir(join(dir, 'server'), { recursive: true });
  await mkdir(join(dir, 'assets'), { recursive: true });
  const data = { ...manifest, name, version };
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
