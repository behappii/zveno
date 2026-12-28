import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build, type InlineConfig } from 'vite';
import { realEstate } from '../examples/real-estate/index.ts';
import { siteConfig } from '../examples/real-estate/site.config.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { initialFiles } from '../scripts/lib/initial-files.ts';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { checkTheme } from '../scripts/check-theme.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { adminViteConfig } from '../packages/admin/src/build/config.ts';
import { buildAdminRegistrySource } from '../packages/admin/src/build/registry-source.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';
import { themeViteConfig } from '../packages/theme-kit/src/build.ts';

async function imports(config: InlineConfig) {
  const built = await build({ ...config, logLevel: 'error', build: { ...config.build, write: false } });
  if (!('output' in built)) throw new Error('Expected a single application build');
  const initial = initialFiles(built.output);
  for (const file of built.output) {
    if (file.type !== 'chunk' || !initial.has(file.fileName)) continue;
    assert.deepEqual(Object.keys(file.modules).filter(path => path.includes('/bits-ui/')), [],
      'Opening the admin shell should not load the visual editor library');
  }
  return built.output.flatMap((file) => file.type === 'chunk' ? Object.keys(file.modules) : []).join('\n');
}

test('only the editor opens without admin navigation in the builder example', () => {
  const source = buildAdminRegistrySource(siteConfig.modules);
  assert.match(source, /pattern: "\/builder\/pages", component: Page\d+ }/);
  assert.match(source, /pattern: "\/builder\/pages\/:id", component: Page\d+, standalone: true }/);
});

test('the local Vite config resolves admin assets from the admin directory', async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-admin-vite-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const compiled = spawnSync(process.execPath, ['run', '--bun', 'vite', 'build', '--outDir', outDir], {
    cwd: resolve('packages/admin'), encoding: 'utf8',
  });
  assert.equal(compiled.status, 0, compiled.stderr);
  assert.match(await readFile(join(outDir, 'index.html'), 'utf8'), /href="\/admin\/assets\/zveno-mark-.*\.svg"/);
  assert.match(await readFile(join(outDir, 'assets/OFL.txt'), 'utf8'), /Onest Project/);
});

test('the builder example has a standalone server graph', async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-server-graph-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const file = join(temp, 'graph.json');
  const compiled = spawnSync(process.execPath, [
    // Include workspace imports so the metafile covers transitive module dependencies.
    'build', 'examples/real-estate/dev.ts', '--target=bun',
    '--outdir', temp, '--metafile=' + file,
  ], { encoding: 'utf8' });
  assert.equal(compiled.status, 0, compiled.stderr);
  const modules = Object.keys(JSON.parse(await readFile(file, 'utf8')).inputs).join('\n');
  assert.match(modules, /modules\/builder\/src\/index\.ts/);
  assert.doesNotMatch(modules, /modules\/cms\//);
});

test('each site builds only the admin pages and public components it uses', { timeout: 120000 }, async (t) => {
  // Svelte's development instrumentation retains re-exports in the entry chunk.
  // Check the production graph distributed to sites.
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  const root = await mkdtemp(join(tmpdir(), 'zveno-builder-graphs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cms = createCmsModule();
  const sites: { modules: readonly ModuleDefinition[]; hasCms: boolean; hasBuilder: boolean }[] = [
    { modules: [cms], hasCms: true, hasBuilder: false },
    { modules: siteConfig.modules, hasCms: false, hasBuilder: true },
    { modules: withBuilder([cms, realEstate]), hasCms: true, hasBuilder: true },
  ];
  for (const { modules, hasCms, hasBuilder } of sites) {
    const admin = await imports(adminViteConfig({ modules, outDir: join(root, 'admin') }));
    const theme = await imports(themeViteConfig({
      modules, packageDir: resolve('packages/theme-default'), outDir: root, blocks: ['hero'],
    }));
    assert.equal(admin.includes('modules/cms/admin/EntryPage.svelte'), hasCms);
    assert.equal(admin.includes('modules/builder/admin/Editor.svelte'), hasBuilder);
    assert.equal(theme.includes('modules/builder/templates/Page.svelte'), hasBuilder);
    assert.equal(admin.includes('kit/builder/Workspace.svelte'), hasCms || hasBuilder);
    assert.equal(admin.includes('/bits-ui/'), hasCms || hasBuilder, 'Bits UI belongs to the visual editor');
    assert.ok(!theme.includes('/bits-ui/'), 'Bits UI must stay out of public themes');
    for (const component of ['Catalog', 'Gallery', 'Price', 'Filter']) {
      const file = 'examples/real-estate/blocks/' + component + '.svelte';
      assert.equal(theme.includes(file), hasBuilder, file);
    }
    assert.doesNotMatch(theme, /(?:packages|modules\/[^/]+)\/admin\//);
    if (!hasCms) assert.doesNotMatch(admin + '\n' + theme, /modules\/cms\//);
  }
});

test('builder activation can augment a module without changing its standalone installation', () => {
  const component = '/custom/Editor.svelte';
  const module: ModuleDefinition = {
    name: 'custom', version: '1',
    builder: {
      activate: (owner) => ({
        ...owner, admin: { group: { label: 'Custom' }, menu: [], pages: [{ path: 'visual', component }] },
      }),
    },
  };
  assert.equal(withBuilder([module])[0].admin?.pages[0].component, component);
  assert.equal(module.admin, undefined);
});

test('theme check verifies a built builder theme without CMS', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-builder-check-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { manifest } = await buildSiteTheme({
    directory: resolve('packages/theme-default'), modules: siteConfig.modules,
    outDir: root,
  });
  await checkTheme('default', manifest.version, root, siteConfig);
});
