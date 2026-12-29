import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import type { TemplateSample } from '@zveno/module-kit';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { probeTheme } from '../packages/kernel/src/themes/probe.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { zip } from './helpers/zip.ts';
const base = JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8'));
const source = (marker: string) => `export function render() { return { head: '', body: ${JSON.stringify(marker)} }; }`;
const bundle = (name: string, version = '1.0.0', code = source(version), templates = base.templates) => zip([
  { name: 'theme.json', data: JSON.stringify({ ...base, name, version, templates }) },
  { name: 'server/index.js', data: code }, { name: 'assets/a.css', data: '' },
]);
async function setup(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-host-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'default', base.version);
  await mkdir(join(dir, 'server'), { recursive: true });
  await writeFile(join(dir, 'theme.json'), JSON.stringify(base));
  await writeFile(join(dir, 'server/index.js'), source('default'));
  const store = new MemoryThemeStore();
  const host = new ThemeHost({ root, store, requiredTemplates: base.templates, log: { error() {} } });
  await host.init();
  return { root, host, store };
}
test('first start registers and activates default', async (t) => {
  const { host, store } = await setup(t);
  assert.equal(host.active().name, 'default');
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'default' });
  assert.equal((await host.list())[0].active, true);
});
test('install adds a theme, refuses the same version and accepts a lower version', async (t) => {
  const { host } = await setup(t);
  await host.install(bundle('plain', '1.1.0'));
  assert.equal(host.active().name, 'default');
  await assert.rejects(() => host.install(bundle('plain', '1.1.0')), /уже установлена/);
  await host.install(bundle('plain'));
  assert.equal(host.loaded('plain')?.version, '1.0.0');
});
test('install rejects missing templates, import failures and render failures', async (t) => {
  const { host, store, root } = await setup(t);
  for (const bytes of [bundle('plain', '1.0.0', source('ok'), ['cms/page']), bundle('plain', '1.0.0', 'throw new Error("broken");'), bundle('plain', '1.0.0', 'export function render(){ throw new Error("broken"); }')]) {
    await assert.rejects(() => host.install(bytes));
    assert.equal(await store.get('plain'), null);
    await assert.rejects(access(join(root, 'plain/1.0.0')));
    assert.equal(host.active().name, 'default');
  }
});
test('upgrade switches the next render, deletes the old folder, downgrade imports fresh code', async (t) => {
  const { host, root } = await setup(t);
  await host.install(bundle('plain', '1.0.0', source('A')));
  await host.activate('plain');
  const snapshot = await host.publicThemes().forRequest({} as never);
  await host.install(bundle('plain', '1.1.0', source('next')));
  await assert.rejects(access(join(root, 'plain/1.0.0')));
  assert.equal((await snapshot.render('cms/404', {})).body, 'A');
  await host.install(bundle('plain', '1.0.0', source('B')));
  const theme = await host.publicThemes().forRequest({} as never);
  assert.equal((await theme.render('cms/404', {})).body, 'B');
});
test('activate unknown theme keeps active one; remove refuses active and clears inactive settings', async (t) => {
  const { host, store, root } = await setup(t);
  await assert.rejects(() => host.activate('missing'));
  await assert.rejects(() => host.remove('default'));
  await host.install(bundle('plain'));
  host.loaded('plain')!.render = () => { throw new Error('now broken'); };
  await assert.rejects(() => host.activate('plain'));
  assert.equal(host.active().name, 'default');
  await store.setSetting('theme.settings.plain', { accent: '#FFFFFF' });
  await host.remove('plain');
  assert.equal(await store.get('plain'), null);
  assert.equal(await store.getSetting('theme.settings.plain'), null);
  await assert.rejects(access(join(root, 'plain')));
});
test('falls back to default when the active theme files are missing', async (t) => {
  const { root, store } = await setup(t);
  await store.upsert({ name: 'missing', version: '1.0.0', manifest: { ...base, name: 'missing' }, installedAt: new Date() });
  await store.setSetting('theme.active', { name: 'missing' });
  let errors = 0;
  const host = new ThemeHost({ root, store, requiredTemplates: base.templates, log: { error() { errors++; } } });
  await host.init();
  assert.equal(host.active().name, 'default');
  assert.ok(errors > 0);
});
test('concurrent installs are serialized', async (t) => {
  const { host } = await setup(t);
  await Promise.all([host.install(bundle('plain')), host.install(bundle('other'))]);
  assert.equal((await host.list()).length, 3);
});

test('a broken page renderer is rejected even when its 404 renderer works', async (t) => {
  const { host } = await setup(t);
  await assert.rejects(() => host.install(bundle('default', '2.0.0', 'export function render(template){ if(template === "cms/page") throw new Error("broken page"); return {head:"",body:"ok"}; }')), /broken page/);
  assert.equal(host.active().version, base.version);
});
test('downgrade refreshes imported sibling modules too', async (t) => {
  const { host } = await setup(t);
  const bytes = (version: string, marker: string) => zip([
    { name: 'theme.json', data: JSON.stringify({ ...base, name: 'plain', version }) },
    { name: 'server/index.js', data: 'import { marker } from "./part.js";export function render(){return {head:"",body:marker}}' },
    { name: 'server/part.js', data: `export const marker=${JSON.stringify(marker)}` },
  ]);
  await host.install(bytes('1.0.0', 'A'));
  await host.install(bytes('1.1.0', 'next'));
  await host.install(bytes('1.0.0', 'B'));
  assert.equal((await host.loaded('plain')!.render('cms/page', {} as never)).body, 'B');
});
test('removed logo fields no longer reserve media after upgrade', async (t) => {
  const { host, store } = await setup(t);
  await host.install(bundle('plain'));
  await store.setSetting('theme.settings.plain', { logo: { kind: 'media', id: 42 } });
  assert.equal((await host.mediaUsage(42)).length, 1);
  const manifest = { ...base, name: 'plain', version: '1.1.0', settings: {} };
  await host.install(zip([{ name: 'theme.json', data: JSON.stringify(manifest) }, { name: 'server/index.js', data: source('ok') }]));
  assert.equal((await host.mediaUsage(42)).length, 0);
});

test('restart after saving settings keeps a referenced pending SVG, including a pinned field', async t => {
  const { root, store } = await setup(t);
  const { DiskStorage } = await import('../packages/kernel/src/storage/disk.ts');
  const { Readable } = await import('node:stream');
  const storage = new DiskStorage(join(root, 'uploads'));
  const key = 'theme-logos/default/confirmed.svg';
  await storage.put(key, Readable.from(['<svg/>']), { contentType: 'image/svg+xml' });
  await store.setSetting('theme.settings.default', { previous: { kind: 'svg', key, width: 10, height: 12 }, $pinned: ['previous'] });
  await store.setSetting('theme.upload.default', { key, createdAt: new Date(0).toISOString() });
  const host = new ThemeHost({ root, store, storage, requiredTemplates: base.templates, log: { error() {} } });
  t.after(() => host.close());
  await host.init();
  assert.equal(await store.getSetting('theme.upload.default'), null);
  (await storage.get(key)).destroy();
});

test('unsaved SVG uploads expire and are removed when their theme is deleted', async (t) => {
  const { root, store } = await setup(t);
  const { DiskStorage } = await import('../packages/kernel/src/storage/disk.ts');
  const { Readable } = await import('node:stream');
  const storage = new DiskStorage(join(root, 'uploads'));
  let now = new Date('2026-10-31T00:00:00Z');
  const host = new ThemeHost({ root, store, storage, requiredTemplates: base.templates, log: { error() {} }, now: () => now });
  t.after(() => host.close());
  await host.init();
  await host.install(bundle('plain'));
  const key = 'theme-logos/plain/temporary.svg';
  await storage.put(key, Readable.from(['<svg/>']), { contentType: 'image/svg+xml' });
  await host.registerPendingLogo('plain', key);
  now = new Date('2026-11-02T00:00:00Z');
  await host.expirePendingLogos();
  await assert.rejects(storage.get(key));
  assert.equal(await store.getSetting('theme.upload.plain'), null);
  await storage.put(key, Readable.from(['<svg/>']), { contentType: 'image/svg+xml' });
  await host.registerPendingLogo('plain', key);
  await host.remove('plain');
  await assert.rejects(storage.get(key));
  assert.equal(await store.getSetting('theme.upload.plain'), null);
});

test('archive mode follows the theme of this request, including previews of older releases', async t => {
  const { host } = await setup(t);
  const old = { ...base, name: 'classic' };
  delete old.archiveMode;
  for (const data of [old, { ...base, name: 'journal', archiveMode: 'paged' }]) {
    await host.install(zip([
      { name: 'theme.json', data: JSON.stringify(data) },
      { name: 'server/index.js', data: source(data.name) },
      { name: 'assets/theme.css', data: '' },
    ]));
  }
  await host.activate('journal');
  const current = host.publicThemes();
  assert.equal((await current.forRequest({} as never)).archiveMode, 'paged');
  assert.equal((await current.forRequest({ previewTheme: 'classic' } as never)).archiveMode, undefined);
  assert.equal((await current.forRequest({} as never)).archiveMode, 'paged');
});

test('install and activation probe an empty archive in the selected mode', async t => {
  const { host } = await setup(t);
  for (const archiveMode of [undefined, 'full', 'paged']) {
    const name = archiveMode ?? 'legacy';
    const renderer = `export function render(template, props) {
      if (template === 'cms/archive') {
        if (props.entry !== null) throw new Error('an archive is not a single entry');
        if (${archiveMode === 'paged'}) {
          if (props.entries || props.archive.items.length || props.archive.pagination.page !== 1
            || props.archive.pagination.pages !== 1 || props.archive.pagination.total !== 0) throw new Error('expected a first page');
        } else if (props.archive || props.entries.length) throw new Error('expected all entries');
      }
      return { head: '', body: 'ok' };
    }`;
    await host.install(zip([
      { name: 'theme.json', data: JSON.stringify({ ...base, name, archiveMode }) },
      { name: 'server/index.js', data: renderer },
    ]));
    await host.activate(name);
    assert.equal(host.active().name, name);
  }
});

test('a different module can keep an entry template named archive', async t => {
  const { root, store, host } = await setup(t);
  await host.close();
  const dir = join(root, 'default', base.version);
  await writeFile(join(dir, 'theme.json'), JSON.stringify({ ...base, templates: [...base.templates, 'shop/archive'] }));
  await writeFile(join(dir, 'server/index.js'), `export function render(template, props) {
    return { head: '', body: template === 'shop/archive' ? props.entry.title : 'ok' };
  }`);
  const restarted = new ThemeHost({ root, store, requiredTemplates: ['shop/archive'], log: { error() {} } });
  t.after(() => restarted.close());
  await restarted.init();
  assert.equal(restarted.active().name, 'default');
});

test('modules opting into samples must cover exactly their required templates', () => {
  const module = { name: 'shop', version: '1', templates: { product: 'Product.svelte' },
    optionalTemplates: { help: 'Help.svelte' } };
  const product = () => ({ entry: null });
  assert.throws(() => new ModuleRegistry([{ ...module, templateSamples: {} }]), /shop\/product/);
  assert.throws(() => new ModuleRegistry([{ ...module, templateSamples: { product, help: product } }]), /shop\/help/);
  assert.throws(() => new ModuleRegistry([{ ...module, templateSamples: { product: null! } }]), /shop\/product/);
  assert.deepEqual(new ModuleRegistry([{ ...module, templateSamples: { product } }]).requiredTemplates,
    [{ name: 'shop/product', sample: product }]);
  assert.deepEqual(new ModuleRegistry([module]).requiredTemplates, [{ name: 'shop/product' }]);
});

test('an empty sample list cannot bypass an obligatory template render', async t => {
  const { root, store, host } = await setup(t);
  await host.close();
  const broken = new ThemeHost({ root, store, fixed: await loadTheme('default', base.version, root), log: { error() {} },
    requiredTemplates: [{ name: 'cms/page', sample: () => [] }] });
  t.after(() => broken.close());
  await assert.rejects(broken.init(), /empty.*cms\/page/i);
});

test('rejects malformed JavaScript samples before calling a permissive renderer', async t => {
  const { host } = await setup(t);
  t.after(() => host.close());
  const site = { name: 'Test site', locales: ['es'], defaultLocale: 'es' };
  for (const json of ['null', '{}', '[{}]', '[null]', '{"entry":42}', '{"entry":[]}']) {
    const sample: TemplateSample = () => JSON.parse(json);
    await assert.rejects(probeTheme(host.active(), [{ name: 'cms/page', sample }], site), /Invalid template sample: cms\/page/, json);
  }
});

test('each sample gets isolated site data, settings and content even when the renderer mutates them', async t => {
  const { host } = await setup(t);
  t.after(() => host.close());
  const site = { name: 'Test site', locales: ['fr', 'es'], defaultLocale: 'es' };
  const data = { entry: null, builderPage: { title: 'Sample', roots: [] } };
  const sample: TemplateSample = () => [data, data];
  const fixed = host.active();
  let calls = 0;
  await probeTheme({
    ...fixed,
    render(_key, props) {
      assert.deepEqual(props.site.locales, ['fr', 'es']);
      assert.equal(props.builderPage?.title, 'Sample');
      assert.equal(props.locale, 'es');
      assert.equal(props.assetBase, fixed.assetBase);
      assert.ok(props.themeSettings?.accent);
      props.themeSettings.accent = '';
      props.builderPage.title = 'changed';
      props.site.name = 'changed';
      calls++;
      return { head: '', body: '' };
    },
  }, [{ name: 'cms/page', sample }], site);
  assert.equal(calls, 2);
  assert.equal(site.name, 'Test site');
  assert.equal(data.builderPage.title, 'Sample');
});

test('loading a theme without a version requires a single installed release', async t => {
  const { root, host } = await setup(t);
  t.after(() => host.close());
  assert.equal((await loadTheme('default', undefined, root)).version, base.version);
  await mkdir(join(root, 'default', '1.0.0'));
  await assert.rejects(loadTheme('default', undefined, root), /верси/);
  assert.equal((await loadTheme('default', base.version, root)).version, base.version);
});
