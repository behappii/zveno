import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { withBuilder } from '@zveno/builder';
import { cmsModule } from '@zveno/cms';
import { parseExtensionDescriptor } from '@zveno/extension-kit';
import type { ModuleDefinition } from '@zveno/module-kit';
import { siteUsersModule } from '@zveno/site-users';
import packagedSiteUsers from '../modules/site-users/src/extension.ts';
import type { TemplateProps } from '@zveno/theme-kit';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { buildExtensionSsr, buildExtensionTheme } from '../scripts/lib/build-extension-ssr.ts';
import { loadReleaseTheme } from '@zveno/kernel/themes/release';

const site = { name: 'My site', locales: ['en'], defaultLocale: 'en' };
const props: TemplateProps = {
  entry: null, locale: 'en', site, settings: {}, assetBase: '',
};
const entry = {
  id: 1, title: '<title>', data: {}, type: 'page', slug: 'hello', translationGroup: 'one',
  status: 'published' as const, locale: 'en', blocks: [
    { type: 'hero', version: 1, props: { title: 'Short key' } },
    { type: 'cms/hero', version: 1, props: { title: 'Qualified key' } },
    { type: 'hero', version: 999, props: { title: 'Unknown version' } },
  ],
};

async function workspace(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-release-ssr-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function assertPortable(directory: string) {
  assert.deepEqual(await readdir(directory), ['index.js']);
  const source = await readFile(join(directory, 'index.js'), 'utf8');
  assert.ok(!source.includes(process.cwd()));
  assert.doesNotMatch(source, /\.svelte\b|node_modules|import\.meta\.url|sourceMappingURL/);
}

test('one prepared theme supports independent CMS, Builder, Site Users and Empty releases', async t => {
  const root = await workspace(t);
  const ssr = new Map<string, string>();
  const assets = new Map<string, string>();
  const modules = withBuilder([cmsModule, siteUsersModule]);
  for (const module of modules) {
    const dir = join(root, module.name, 'ssr');
    await buildExtensionSsr(module, dir);
    await assertPortable(dir);
    ssr.set(module.name, join(dir, 'index.js'));
    assets.set(module.name, `/_extensions/generation/${module.name}/assets/`);
  }
  for (const name of ['default', 'plain']) {
    const copy = join(root, 'publisher', name);
    await cp(resolve('packages/theme-' + name), copy, { recursive: true });
    const descriptor = parseExtensionDescriptor(JSON.parse(await readFile(join(copy, 'extension.json'), 'utf8')));
    const dir = join(root, name);
    await buildExtensionTheme(copy, dir);
    await rm(copy, { recursive: true });
    await assertPortable(join(dir, 'server'));
    const files = await readdir(join(dir, 'assets'));
    assert.ok(files.includes('tokens.css'));
    assert.ok(!files.includes('search.css') && !files.includes('builder.css'));
    const theme = await loadReleaseTheme(dir, modules, ssr, assets, site);
    assert.equal(theme.name, descriptor.name);
    assert.equal(theme.version, descriptor.version);
    const host = new ThemeHost({
      root, fixed: theme, site, requiredTemplates: ['cms/page', 'builder/page'],
      store: new MemoryThemeStore(), log: { error() {} },
    });
    t.after(() => host.close());
    await host.init();
    assert.ok(await host.ready());
    const services = await host.publicThemes().forRequest({ url: '/' } as never);
    assert.equal(services.supports?.('site-users/auth'), true);
    assert.equal(services.supports?.('builder/page'), true);
    assert.equal(services.supports?.('missing/page'), false);

    const page = await services.render('cms/page', { ...props, entry, assetBase: theme.assetBase });
    assert.match(page.body, name === 'plain' ? /plain-entry/ : /theme\/cms\/page/);
    assert.match(page.body, /&lt;title(?:>|&gt;)/);
    assert.match(page.body, /Short key/);
    assert.match(page.body, /Qualified key/);
    assert.match(page.body, /Unsupported block: hero/);
    assert.doesNotMatch(page.head + page.body, /Unknown version|<script/);
    const search = await services.render('cms/search', {
      ...props, assetBase: theme.assetBase, search: { q: 'a', page: 1, perPage: 20, total: 0, items: [] },
    });
    assert.match(search.body, /data-template="cms\/search"/);
    assert.ok(search.head.includes(assets.get('cms') + 'search.css'));
    const auth = await services.render('site-users/auth', { ...props, account: { title: 'Member sign in' } });
    assert.match(auth.body, /Member sign in/);
    const builder = await services.render('builder/page', { ...props, builderPage: {
      title: 'Layout', roots: [{ type: 'builder/section', props: {}, children: [
        { type: 'builder/text', props: { text: 'Nested' } },
        { type: 'cms/hero', props: { title: 'From CMS' } },
      ] }],
    } });
    assert.match(builder.body, /zv-builder-section.*Nested.*From CMS/s);
    if (name === 'plain') assert.match(builder.body, /plain-hero/);
    assert.ok(builder.head.includes(assets.get('builder') + 'builder.css'));

    const empty = await loadReleaseTheme(dir, [siteUsersModule], new Map());
    assert.equal(empty.supports?.('cms/page'), false);
    assert.equal(empty.supports?.('site-users/auth'), false, 'X2 optional template uses its native fallback');
    assert.equal((await loadReleaseTheme(dir, [], new Map())).supports?.('builder/page'), false);
    assert.match((await services.render('cms/page', { ...props, entry })).body, /Qualified key/);
    const file = ssr.get('builder')!;
    const original = await readFile(file);
    await writeFile(file, '// unexpected change');
    assert.equal(await host.ready(), false, 'readiness must detect a changed SSR component');
    await writeFile(file, original);
    assert.equal(await host.ready(), true);
  }
});

test('a failed optional override falls back to the module for that request only', async t => {
  const root = await workspace(t);
  const copy = join(root, 'publisher');
  await cp(resolve('packages/theme-plain'), copy, { recursive: true });
  await writeFile(join(copy, 'templates/cms/search.svelte'), `<script>export let props;</script>
    {#if props.search.q}<p>{props.search.results.length}</p>{:else}<p>Custom search</p>{/if}`);
  // Hold the fallback between awaits while another request uses the same theme and template.
  const server = join(copy, 'src/server.ts');
  await writeFile(server, (await readFile(server, 'utf8')).replace('= (template, props) => {', `= async (template, props) => {
    if (templateSources[template] === 'module') await props.pause?.();
  `));
  const themeDir = join(root, 'theme');
  await buildExtensionTheme(copy, themeDir);
  await buildExtensionSsr(cmsModule, join(root, 'ssr'));
  const theme = await loadReleaseTheme(themeDir, [cmsModule], new Map([['cms', join(root, 'ssr/index.js')]]),
    new Map([['cms', '/_extensions/generation/cms/assets/']]), site);
  assert.equal(theme.supports?.('cms/search'), true);
  const search = { q: 'sample', page: 1, perPage: 20, total: 1,
    items: [{ href: '/page', title: 'CMS result', excerpt: '' }] };
  let entered!: () => void;
  let resume!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { resume = resolve; });
  const pending = Promise.resolve(theme.render('cms/search', {
    ...props, search, pause() { entered(); return gate; },
  }));
  const compatible = () => theme.render('cms/search', { ...props, search: { ...search, q: '' } });
  try {
    assert.equal(await Promise.race([started, pending]), undefined, 'Expected the module fallback to pause');
    assert.match((await compatible()).body, /Custom search/);
  } finally { resume(); }
  const result = await pending;
  assert.match(result.body, /CMS result/);
  assert.match(result.head, /\/_extensions\/generation\/cms\/assets\/search\.css/);
  assert.match((await compatible()).body, /Custom search/);
});

test('activation probes mandatory pairs and never resolves source files or foreign bundles', async t => {
  const root = await workspace(t);
  const copy = join(root, 'publisher');
  await cp(resolve('packages/theme-plain'), copy, { recursive: true });
  const theme = join(root, 'theme');
  const module: ModuleDefinition = {
    name: 'demo', version: '1.0.0', templates: { product: join(root, 'Product.svelte') },
    templateSamples: { product: () => ({ entry }) },
  };
  await writeFile(module.templates!.product, `<script>
    import { getContext } from 'svelte';
    export let props;
    const label = getContext('label');
  </script><p>{label} {props.entry.title}</p>`);
  const ssr = new Map([['demo', join(root, 'ssr/index.js')]]);
  await buildExtensionSsr(module, join(root, 'ssr'));
  await rm(module.templates!.product);
  const raw = JSON.parse(await readFile(join(copy, 'theme.json'), 'utf8'));
  raw.templates.push('demo/product', 'site-users/auth');
  await writeFile(join(copy, 'theme.json'), JSON.stringify(raw));
  await mkdir(join(copy, 'templates/demo'));
  await writeFile(join(copy, 'templates/demo/product.svelte'), '<script>throw new Error("old theme")</script>');
  await mkdir(join(copy, 'templates/site-users'));
  await writeFile(join(copy, 'templates/site-users/auth.svelte'), '<p>Custom login</p>');
  const shell = join(copy, 'src/Theme.svelte');
  await writeFile(shell, (await readFile(shell, 'utf8')).replace('export let template: string;', `
    import { setContext } from 'svelte';
    setContext('label', 'Theme context');
    export let template: string;
  `));
  await buildExtensionTheme(copy, theme);
  const loaded = await loadReleaseTheme(theme, [module], ssr);
  assert.match((await loaded.render('demo/product', { ...props, entry })).body, /Theme context &lt;title(?:>|&gt;)/);
  assert.equal(loaded.supports?.('site-users/auth'), false);
  const users = await loadReleaseTheme(theme, [packagedSiteUsers], new Map());
  assert.equal(users.supports?.('site-users/auth'), true, 'X2 accepts a custom auth template without an SSR bundle');
  assert.match((await users.render('site-users/auth', props)).body, /Custom login/);
  await assert.rejects(() => loadReleaseTheme(theme, [module], new Map()), /demo\/product/);
  await assert.rejects(() => loadReleaseTheme(theme, [{ ...module, version: '2.0.0' }], ssr), /demo/);
  await assert.rejects(() => loadReleaseTheme(theme, [{ ...module, blocks: { extra: 'opaque' } }], ssr), /demo/);
  const incompatible = join(root, 'incompatible.js');
  await writeFile(incompatible, (await readFile(ssr.get('demo')!, 'utf8'))
    .replace(/"compiler":"[^"]+"/, '"compiler":"5.0.0"'));
  await assert.rejects(() => loadReleaseTheme(theme, [module], new Map([['demo', incompatible]])), /Svelte/);
  await assert.rejects(() => loadReleaseTheme(theme, [], ssr), /demo/);
  await assert.rejects(() => loadReleaseTheme(theme, [{ ...module, templateSamples: {
    product: () => ({ entry: null }),
  } }], ssr), /demo\/product/);
  const old = join(root, 'legacy');
  await mkdir(join(old, 'server'), { recursive: true });
  await writeFile(join(old, 'theme.json'), JSON.stringify(raw));
  await writeFile(join(old, 'server/index.js'), 'export function render() {return { head: "", body: "" }}');
  await assert.rejects(() => loadReleaseTheme(old, [module], ssr), /совместим|пересобер/i);
});

test('a standalone theme cannot bundle a sibling site configuration or expose local paths', async t => {
  const root = await workspace(t);
  const copy = join(root, 'theme');
  await cp(resolve('packages/theme-plain'), copy, { recursive: true });
  const override = join(copy, 'templates/cms/page.svelte');
  await writeFile(join(root, 'site.config.ts'), 'export const site = "sibling site";');
  await writeFile(override, '<script>import {site} from "../../../site.config.ts";</script><p>{site}</p>');
  await assert.rejects(() => buildExtensionTheme(copy, join(root, 'foreign')), /за пределами|исходник/i);
  await writeFile(override, '<p>/home/author/private/entry.ts</p>');
  await assert.rejects(() => buildExtensionTheme(copy, join(root, 'local')), /локальн|исходник/i);
});
