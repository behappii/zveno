import plainManifest from '../packages/theme-plain/theme.json' with { type: 'json' };
import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { themeViteConfig, type BuildModule } from '../packages/theme-kit/src/build.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { builderBlocks, builderComponents } from '../modules/builder/src/blocks.ts';
import { buildSiteAdmin, buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { zip } from './helpers/zip.ts';

async function workspace(t: { after(fn: () => Promise<void>): void }) {
  await mkdir('dist', { recursive: true });
  const root = await mkdtemp(resolve('dist/.builder-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('themes select builder overrides by qualified key and retain CMS short keys', async (t) => {
  const root = await workspace(t);
  const news = join(root, 'News.svelte');
  const shop = join(root, 'Shop.svelte');
  const cms = join(root, 'Cms.svelte');
  await Promise.all([
    writeFile(news, '<p>news default</p>'),
    writeFile(shop, '<p>shop default</p>'),
    writeFile(cms, '<p>cms hero</p>'),
  ]);
  const modules: BuildModule[] = [
    { name: 'news', blocks: { card: news, hero: news }, builder: { blocks: [{ name: 'card' }, { name: 'hero' }] } },
    { name: 'shop', blocks: { card: shop }, builder: { blocks: [{ name: 'card' }] } },
    { name: 'cms', blocks: { hero: cms }, blockAliases: { hero: 'hero' }, builder: { blocks: [{ name: 'hero' }] } },
  ];
  for (const [theme, override] of [['overrides', true], ['originals', false]] as const) {
    const packageDir = join(root, theme);
    const outDir = join(packageDir, 'out');
    await mkdir(join(packageDir, 'src'), { recursive: true });
    if (override) {
      await mkdir(join(packageDir, 'blocks/news'), { recursive: true });
      await writeFile(join(packageDir, 'blocks/news/card.svelte'), '<p>news override</p>');
    }
    await writeFile(join(packageDir, 'src/server.ts'), `
      import { render } from 'svelte/server';
      import { builderComponents, blockComponents } from 'virtual:zveno-registry';
      export const legacyKeys = Object.keys(blockComponents);
      export function html() {
        return [
          builderComponents['news/card'], builderComponents['shop/card'], blockComponents.hero,
        ].map(component => render(component).body).join('');
      }
    `);
    await build({ ...themeViteConfig({ packageDir, outDir, modules, blocks: ['hero'] }), logLevel: 'silent' });
    const built = await import(pathToFileURL(join(outDir, 'server/index.js')).href);
    const html = built.html();
    assert.ok(html.includes(override ? 'news override' : 'news default'));
    assert.ok(html.includes('shop default'));
    assert.ok(html.includes('cms hero'));
    assert.deepEqual(built.legacyKeys, ['hero']);
  }
});

test('builder-only assets contain a working builder template in both themes and no CMS routes', async (t) => {
  const root = await workspace(t);
  const card = join(root, 'Card.svelte');
  const adminPage = join(root, 'AdminPage.svelte');
  await writeFile(card, `
    <script>
      export let props, data, locale, assetBase;
    </script>
    <a href="/apartments" lang={locale} data-asset-base={assetBase}>{props.label} {data.price}</a>
  `);
  await writeFile(adminPage, '<h1>Builder pages</h1>');
  const modules = [
    {
      name: 'builder', version: '1.0.0',
      templates: { page: resolve('modules/builder/templates/Page.svelte') },
      blocks: builderComponents,
      builder: { blocks: builderBlocks },
      admin: { group: { label: 'Builder' }, pages: [{ path: 'pages', component: adminPage }], menu: [{ path: 'pages', label: 'Builder pages' }] },
    },
    { name: 'homes', version: '1.0.0', blocks: { card }, builder: { blocks: [{ name: 'card' }] } },
  ];
  for (const [name, version, css] of [['default', defaultManifest.version, 'theme'], ['plain', plainManifest.version, 'plain']]) {
    const { output, manifest } = await buildSiteTheme({ directory: `packages/theme-${name}`, modules, outDir: root });
    const services = await loadTheme(name, version, join(root, 'themes'));
    const { templateSources } = await import(pathToFileURL(join(output, 'server/index.js')).href);
    assert.deepEqual(manifest.templates, ['builder/page']);
    const assets = await readdir(join(output, 'assets'));
    assert.ok(!assets.includes('search.css'));
    assert.ok(!assets.includes('taxonomy.css'));
    assert.ok(assets.includes('tokens.css'));
    assert.ok(assets.includes('builder.css'));
    assert.deepEqual(Object.keys(templateSources), manifest.templates);
    assert.equal(services.supports?.('builder/page'), true);
    assert.equal(services.supports?.('cms/page'), false);
    const props: TemplateProps = {
      entry: null,
      site: { name: 'Homes', locales: ['en'], defaultLocale: 'en' },
      settings: {},
      assetBase: services.assetBase,
      locale: 'en',
      builderPage: {
        title: 'Find a home',
        roots: [
          { type: 'homes/card', props: { label: 'Apartment' }, data: { price: 250000 } },
          { type: 'missing/<script>', props: {} },
        ],
      },
    };
    const { body, head } = await services.render('builder/page', props);
    assert.ok(head.includes('<title>Find a home · Homes</title>'));
    assert.ok(head.includes(`${services.assetBase}/${css}.css`));
    assert.ok(head.includes(`${services.assetBase}/builder.css`));
    assert.match(body, /<h1[^>]*>Find a home<\/h1>/);
    assert.match(body, /lang="en"[^>]*>Apartment 250000<\/a>/);
    assert.ok(body.includes(`data-asset-base="${services.assetBase}"`));
    assert.ok(body.includes('Unsupported block: missing/&lt;script'));
    assert.doesNotMatch(body, /href="(?:\/en)?\/blog"|<script>|data-builder-id/);

    const [leaf] = props.builderPage!.roots;
    const preview = await services.render('builder/page', {
      ...props, themeSettings: { accent: '#1F7A4D' }, builderPage: {
        ...props.builderPage!,
        roots: [{ ...leaf, id: 'preview-parent', children: [leaf, leaf] }],
      },
    });
    assert.doesNotMatch(preview.body, /\sstyle="/, 'the admin CSP blocks style attributes inside srcdoc');
    assert.match(preview.body, /data-builder-accent="#1F7A4D"/);
    assert.match(preview.body.replace(/<!--.*?-->/gs, ''), /<div data-builder-id="preview-parent">(?:\s*<a[^>]*>Apartment 250000<\/a>){3}\s*<\/div>/);

    const layout = {
      type: 'builder/section', props: {}, style: { tone: 'accent', gap: 'lg' } as const,
      children: [{
        type: 'builder/columns', props: {},
        children: [
          { type: 'builder/column', props: {}, children: [leaf] },
          { type: 'builder/column', props: {}, style: { align: 'end' } as const, children: [leaf] },
        ],
      }],
    };
    const nested = await services.render('builder/page', {
      ...props, builderPage: { ...props.builderPage!, roots: [layout] },
    });
    const clean = nested.body.replace(/<!--.*?-->/gs, '');
    assert.match(clean, /<section class="zv-builder-section zv-builder-gap--lg zv-builder-tone--accent">\s*<div class="zv-builder-columns">/);
    assert.match(clean, /<div class="zv-builder-column">\s*<a[^>]*>Apartment 250000<\/a>\s*<\/div>/);
    assert.match(clean, /<div class="zv-builder-column zv-builder-align--end">\s*<a[^>]*>Apartment 250000<\/a>\s*<\/div>/);
    assert.doesNotMatch(clean, /data-builder-id=/);
    const layoutPreview = await services.render('builder/page', {
      ...props, builderPage: { ...props.builderPage!, roots: [{ ...layout, id: 'preview-section' }] },
    });
    assert.match(layoutPreview.body, /<section[^>]*data-builder-id="preview-section"/);
    assert.doesNotMatch(layoutPreview.body, /\sstyle="/, 'layout styling works without inline styles in srcdoc');
  }
  const outDir = join(root, 'admin');
  await buildSiteAdmin({ modules, outDir });
  const adminModules = await Promise.all((await readdir(join(outDir, 'assets')))
    .filter((name) => name.endsWith('.js')).map((name) => readFile(join(outDir, 'assets', name), 'utf8')));
  const admin = adminModules.join('\n');
  assert.ok(admin.includes('/builder/pages'));
  assert.doesNotMatch(admin, /\/cms\/(?:pages|submissions|site)/);
});

test('both themes package the enabled CMS template styles', async (t) => {
  const root = await workspace(t);
  const modules = [createCmsModule()];
  for (const name of ['default', 'plain']) {
    const { output, manifest } = await buildSiteTheme({ directory: `packages/theme-${name}`, modules, outDir: root });
    const assets = await readdir(join(output, 'assets'));
    assert.ok(manifest.templates.includes('cms/search'));
    assert.ok(manifest.templates.includes('cms/taxonomy'));
    assert.ok(assets.includes('search.css'));
    assert.ok(assets.includes('taxonomy.css'));
    assert.ok(assets.includes('tokens.css'));
    assert.ok(!assets.includes('builder.css'));
  }
});

test('themes built before the builder still work on CMS sites and cannot replace a compatible active theme', async (t) => {
  const root = await workspace(t);
  const manifest = JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8'));
  const legacy = { ...manifest, version: '0.9.0' };
  const dir = join(root, 'default', legacy.version);
  await mkdir(join(dir, 'server'), { recursive: true });
  const renderer = 'export function render(template) { return { head: "", body: template }; }';
  await writeFile(join(dir, 'theme.json'), JSON.stringify(legacy));
  await writeFile(join(dir, 'server/index.js'), renderer);
  const store = new MemoryThemeStore();
  const cmsHost = new ThemeHost({ root, store, requiredTemplates: legacy.templates, log: { error() {} } });
  t.after(() => cmsHost.close());
  await cmsHost.init();
  assert.equal((await cmsHost.active().render('cms/page', {} as never)).body, 'cms/page');

  const compatible = { ...manifest, templates: [...manifest.templates, 'builder/page'] };
  const builderDir = join(root, 'default', compatible.version);
  await mkdir(join(builderDir, 'server'), { recursive: true });
  await writeFile(join(builderDir, 'theme.json'), JSON.stringify(compatible));
  await writeFile(join(builderDir, 'server/index.js'), renderer);
  await store.upsert({ name: compatible.name, version: compatible.version, manifest: compatible, installedAt: new Date() });
  await cmsHost.close();
  const builderHost = new ThemeHost({ root, store, requiredTemplates: compatible.templates, log: { error() {} } });
  t.after(() => builderHost.close());
  await builderHost.init();
  await assert.rejects(() => builderHost.install(zip([
    { name: 'theme.json', data: JSON.stringify(legacy) },
    { name: 'server/index.js', data: renderer },
  ])), /builder\/page/);
  assert.equal(builderHost.active().version, compatible.version);
  assert.equal((await builderHost.active().render('builder/page', {} as never)).body, 'builder/page');
});
