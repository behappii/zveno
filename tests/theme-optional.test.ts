import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { build } from 'vite';
import type { PublicServices } from '@zveno/module-kit';
import { themeViteConfig } from '../packages/theme-kit/src/build.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { zip } from './helpers/zip.ts';

const currentManifest = JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8'));
// A legacy ZIP keeps the original four required templates, independently of
// capabilities added to the current built-in theme.
const { archiveMode: _mode, ...legacyManifest } = currentManifest;
const manifest = { ...legacyManifest, version: '1.0.0', templates: ['cms/page', 'cms/post', 'cms/archive', 'cms/404'] };

test('legacy ZIP installs activates and restarts without new optional templates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-optional-host-'));
  const store = new MemoryThemeStore();
  const hosts: ThemeHost[] = [];
  try {
    const dir = join(root, 'default/1.0.0');
    await mkdir(join(dir, 'server'), { recursive: true });
    await writeFile(join(dir, 'theme.json'), JSON.stringify(manifest));
    const code = 'export function render(template){return {head:"",body:template}}';
    await writeFile(join(dir, 'server/index.js'), code);
    const host = new ThemeHost({ root, store, requiredTemplates: manifest.templates, log: { error() {} } });
    hosts.push(host);
    await host.init();
    await host.install(zip([
      { name: 'theme.json', data: JSON.stringify({ ...manifest, name: 'legacy' }) },
      { name: 'server/index.js', data: code },
    ]));
    await host.activate('legacy');
    const services = await host.publicThemes().forRequest({ url: '/' } as never);
    assert.equal(services.supports?.('cms/page'), true);
    assert.equal(services.archiveMode, undefined);
    assert.equal(services.supports?.('cms/search'), false);
    assert.equal((await services.render('cms/page', {})).body, 'cms/page');
    await host.install(zip([
      { name: 'theme.json', data: JSON.stringify({ ...manifest, name: 'extra', templates: [...manifest.templates, 'cms/search'] }) },
      { name: 'server/index.js', data: 'export function render(template){if(template==="cms/search")throw new Error("requires real search props");return {head:"",body:template}}' },
    ]));
    const extra = host.loaded('extra')!;
    assert.equal(extra.supports?.('cms/search'), true);
    const preview = await host.publicThemes().forRequest({ url: '/?theme=extra', previewTheme: 'extra' } as never);
    assert.equal(preview.supports?.('cms/search'), true, 'capabilities belong to the selected preview theme');
    assert.equal((await host.publicThemes().forRequest({ url: '/' } as never)).supports?.('cms/search'), false);
    await assert.rejects(async () => extra.render('cms/search', {} as never), /requires real search props/);
    await host.close();
    const restarted = new ThemeHost({ root, store, requiredTemplates: manifest.templates, log: { error() {} } });
    hosts.push(restarted);
    await restarted.init();
    assert.equal(restarted.active().name, 'legacy');
    assert.equal((await restarted.publicThemes().forRequest({ url: '/' } as never)).supports?.('cms/search'), false);
  } finally {
    for (const host of hosts) await host.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('direct loaded theme exposes capabilities from its manifest', async () => {
  const theme: PublicServices = await loadTheme('default', currentManifest.version, 'dist/themes');
  assert.equal(theme.supports?.('cms/page'), true);
  assert.equal(theme.supports?.('cms/search'), true);
  assert.equal(theme.supports?.('cms/made-up'), false);
});

test('theme build includes optional module templates and honors theme overrides', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-optional-build-'));
  try {
    const packageDir = join(root, 'theme');
    await mkdir(join(packageDir, 'src'), { recursive: true });
    await mkdir(join(packageDir, 'templates/demo'), { recursive: true });
    const source = join(root, 'Default.svelte');
    const optional = join(root, 'Optional.svelte');
    await writeFile(source, '<main>Required</main>');
    await writeFile(optional, '<main>Optional</main>');
    await writeFile(join(packageDir, 'templates/demo/help.svelte'), '<main>Override</main>');
    await writeFile(join(packageDir, 'src/server.ts'), `
      import { templateComponents, templateSources } from 'virtual:zveno-registry';
      export { templateSources };
      export function render() { return { head: '', body: Object.keys(templateComponents).sort().join(',') }; }
    `);
    const module = { name: 'demo', templates: { page: source }, optionalTemplates: { help: optional, extra: optional } };
    await build({ ...themeViteConfig({ packageDir, outDir: join(root, 'out'), modules: [module], blocks: [] }), logLevel: 'silent' });
    const built = await import(pathToFileURL(join(root, 'out/server/index.js')).href);
    assert.equal(built.render().body, 'demo/extra,demo/help,demo/page');
    assert.deepEqual(built.templateSources, { 'demo/page': 'module', 'demo/help': 'theme', 'demo/extra': 'module' });
    await assert.rejects(() => build({
      ...themeViteConfig({
        packageDir, outDir: join(root, 'duplicate'), blocks: [],
        modules: [{ ...module, optionalTemplates: { page: optional } }],
      }), logLevel: 'silent',
    }), /duplicate|both|required|конфликт|повтор/i);
  } finally { await rm(root, { recursive: true, force: true }); }
});
