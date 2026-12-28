import plainManifest from '../packages/theme-plain/theme.json' with { type: 'json' };
import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import type { Block, TemplateProps } from '../packages/theme-kit/src/index.ts';

async function fixture(blocks: Block[] = [], locale = 'ru') {
  const theme = await loadTheme('plain', plainManifest.version, 'dist/themes');
  const props: TemplateProps = {
    entry: { id: 1, type: 'page', locale, translationGroup: 'g', slug: 'about', status: 'published', title: 'Plain page', data: {}, blocks },
    site: { name: 'Example', locales: ['ru', 'en'], defaultLocale: 'ru' },
    settings: {}, locale, assetBase: theme.assetBase,
    translations: [{ locale: locale === 'ru' ? 'en' : 'ru', label: locale === 'ru' ? 'EN' : 'RU', href: locale === 'ru' ? '/en/about' : '/about' }],
    blockVersions: { hero: 1, 'rich-text': 2, image: 2 },
  };
  return { theme, props };
}

test('renders all CMS templates without script tags', async () => {
  const { theme, props } = await fixture();
  for (const template of ['cms/page', 'cms/post', 'cms/archive', 'cms/404']) {
    const html = await theme.render(template, { ...props, entries: [props.entry!] });
    assert.match(html.body, /<main/);
    assert.doesNotMatch(html.head + html.body, /<script\b/i);
    assert.match(html.head, /plain\.css/);
  }
});

test('uses RU and EN strings and actual translation links', async () => {
  for (const [locale, skip, nav, journal, href] of [
    ['ru', 'К содержимому', 'Навигация сайта', 'Журнал', '/en/about'],
    ['en', 'Skip to content', 'Site navigation', 'Journal', '/about'],
  ]) {
    const { theme, props } = await fixture([], locale);
    const { body } = await theme.render('cms/page', props);
    for (const text of [skip, nav, journal, `href="${href}"`]) assert.ok(body.includes(text), text);
  }
});

test('leaves cta, cards and code to the fallback block', async () => {
  const { theme, props } = await fixture(['cta', 'cards', 'code'].map((type) => ({ type, version: 1, props: { title: 'Hidden content' } })));
  const { body } = await theme.render('cms/page', props);
  for (const type of ['cta', 'cards', 'code']) assert.match(body, new RegExp(`class="block-fallback" data-block-type="${type}"`));
  assert.doesNotMatch(body, /Hidden content/);
});

test('renders hero, rich-text and image with its own markup', async () => {
  const { theme, props } = await fixture([
    { type: 'hero', version: 1, props: { title: 'Hero title', text: 'Hero text', primaryLabel: 'Read', primaryHref: '/blog' } },
    { type: 'rich-text', version: 2, props: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rich content', marks: [{ type: 'bold' }] }] }] } } },
    { type: 'image', version: 2, props: { image: { src: '/media/photo.jpg', width: 800, height: 600, alt: 'Photo', sources: [] }, caption: 'Caption' } },
  ]);
  const { body } = await theme.render('cms/page', props);
  for (const name of ['hero', 'rich-text', 'image']) assert.match(body, new RegExp(`class="plain-${name}"`));
  assert.match(body.replace(/<!--.*?-->/gs, ''), /<strong>Rich content<\/strong>/);
  assert.match(body, /<picture>/);
  assert.match(body, /href="\/blog"/);
  assert.match(body, /<figcaption>Caption<\/figcaption>/);
  assert.doesNotMatch(body, /block-fallback|zveno-mark/);
});

test('both themes render the prepared post cover outside the editable body', async () => {
  const { props } = await fixture();
  props.entry!.type = 'post';
  props.entry!.data.cover = { src: '/media/cover.jpg', width: 900, height: 600, alt: 'Обложка', sources: [] };
  for (const [name, version] of [['plain', plainManifest.version], ['default', defaultManifest.version]]) {
    const theme = await loadTheme(name, version, 'dist/themes');
    const { body } = await theme.render('cms/post', props);
    assert.match(body, /src="\/media\/cover.jpg"/);
    assert.match(body, /alt="Обложка"/);
  }
});

test('escapes entry titles', async () => {
  const { theme, props } = await fixture();
  props.entry!.title = '<script>alert(1)</script>';
  for (const template of ['cms/page', 'cms/post', 'cms/archive']) {
    const result = await theme.render(template, { ...props, entries: [props.entry!] });
    assert.doesNotMatch(result.head + result.body, /<script>/);
    assert.match(result.body, /&lt;script(?:>|&gt;)/);
  }
});

test('uses themeSettings accent and logo with plain defaults', async () => {
  const { theme, props } = await fixture();
  const defaults = await theme.render('cms/page', props);
  assert.match(defaults.body, /--plain-accent:\s*#7A4DE8/);
  assert.ok(defaults.body.includes(`${theme.assetBase}/plain-logo.png`));
  const custom = await theme.render('cms/page', { ...props, themeSettings: { accent: '#1F7A4D', logo: { src: '/media/custom.png', width: 90, height: 30, alt: 'Custom' } } });
  assert.match(custom.body, /--plain-accent:\s*#1F7A4D/);
  assert.match(custom.body, /src="\/media\/custom.png" width="90" height="30" alt="Custom"/);
});

test('plain ZIP renders with only Bun outside the repository', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zveno-plain-'));
  try {
    const unzip = spawnSync('unzip', ['-q', `dist/plain-${plainManifest.version}.zip`, '-d', dir]);
    assert.equal(unzip.status, 0);
    const script = `const {render} = await import(${JSON.stringify(pathToFileURL(join(dir, 'server/index.js')).href)}); const html = render('cms/404', {entry:null,settings:{},locale:'en',assetBase:'/assets',site:{name:'Example',locales:['en'],defaultLocale:'en'}}); if (!html.body.includes('Page not found') || html.body.includes('<script')) process.exit(1);`;
    const result = spawnSync(process.execPath, ['-e', script], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Default and Plain 404 pages omit the journal when the site has no archive', async () => {
  const { theme: plain, props } = await fixture();
  const defaultTheme = await loadTheme('default', defaultManifest.version, 'dist/themes');
  for (const theme of [defaultTheme, plain]) {
    const base = await theme.render('cms/404', {
      ...props, entry: null, assetBase: theme.assetBase, translations: [],
      site: { ...props.site, locales: [props.locale], archiveEnabled: false },
    });
    assert.doesNotMatch(base.body, /href="(?:\/en)?\/blog"/);
    const full = await theme.render('cms/404', { ...props, entry: null, assetBase: theme.assetBase });
    assert.match(full.body, /href="\/blog"/);
  }
});

test('ordinary CMS pages keep their hero block on the canvas and published page', async () => {
  const { theme: plain, props } = await fixture();
  const defaultTheme = await loadTheme('default', defaultManifest.version, 'dist/themes');
  for (const theme of [defaultTheme, plain]) {
    const page = await theme.render('cms/page', {
      ...props, assetBase: theme.assetBase,
      entry: { ...props.entry!, slug: 'ordinary', blocks: [
        { type: 'hero', version: 1, props: { title: 'Ordinary hero' } },
      ] },
    });
    assert.match(page.body, /Ordinary hero/);
  }
});

test('Default and Plain do not invent a URL for a hero secondary action', async () => {
  const { theme: plain, props } = await fixture();
  const defaultTheme = await loadTheme('default', defaultManifest.version, 'dist/themes');
  for (const theme of [defaultTheme, plain]) {
    const page: TemplateProps = {
      ...props, assetBase: theme.assetBase,
      entry: { ...props.entry!, slug: 'home', blocks: [{ type: 'hero', version: 1, props: {
        variant: 'home', title: 'Home hero', secondaryLabel: 'Second action',
      } }] },
      site: { ...props.site, archiveEnabled: false },
    };
    const missing = await theme.render('cms/page', page);
    assert.doesNotMatch(missing.body, /Second action/);
    const hero = page.entry!.blocks[0]!;
    const valid = await theme.render('cms/page', {
      ...page, entry: { ...page.entry!, blocks: [{ ...hero, props: { ...hero.props, secondaryHref: '/about' } }] },
    });
    assert.match(valid.body, /href="\/about"[^>]*>Second action<\/a>/);
  }
});
