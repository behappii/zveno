import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseFragment, serialize, type DefaultTreeAdapterTypes as HtmlTree } from 'parse5';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { zip } from './helpers/zip.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import type { ArchiveCard, ContentEntry, TemplateProps } from '../packages/theme-kit/src/index.ts';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';

const legacyEntry: ContentEntry = {
  id: 1, type: 'post', locale: 'ru', translationGroup: 'legacy',
  slug: 'legacy', title: 'Старая запись', data: {}, status: 'published', blocks: [],
};
const card: ArchiveCard = {
  id: 2, type: 'post', locale: 'en', translationGroup: 'current',
  slug: 'current', title: 'Current archive card', data: { excerpt: 'Card excerpt', availableLocales: ['RU', 'EN'] },
  publishedAt: '2026-12-28T00:00:00.000Z',
};

function elements(parent: HtmlTree.ParentNode): HtmlTree.Element[] {
  return parent.childNodes.flatMap((node) => 'tagName' in node ? [node, ...elements(node)] : []);
}

function attribute(node: HtmlTree.Element, name: string) {
  return node.attrs.find((attribute) => attribute.name === name)?.value;
}

function navigation(body: string) {
  const nav = elements(parseFragment(body)).find((node) => node.tagName === 'nav' && (
    attribute(node, 'aria-label') === 'Archive pages' || attribute(node, 'aria-label') === 'Страницы архива'
  ));
  assert.ok(nav, 'archive navigation should have a localized accessible name');
  return nav;
}

function links(nav: HtmlTree.Element) {
  return elements(nav).filter((node) => node.tagName === 'a').map((node) => ({
    rel: attribute(node, 'rel'), href: attribute(node, 'href'), label: serialize(node).trim(),
  }));
}

for (const name of ['default', 'plain']) {
  test(`${name} renders archive cards and accessible pagination in the built theme`, async (t) => {
    const outDir = await mkdtemp(join(tmpdir(), 'zveno-archive-theme-'));
    t.after(() => rm(outDir, { recursive: true, force: true }));
    const modules = [createCmsModule()];
    const { manifest, archive } = await buildSiteTheme({
      directory: `packages/theme-${name}`, modules, outDir,
    });
    const theme = await loadTheme(name, manifest.version, join(outDir, 'themes'));
    const props = {
      locale: 'en', assetBase: theme.assetBase!, entry: null, settings: {},
      site: { name: 'Zveno', locales: ['ru', 'en'], defaultLocale: 'ru' }, entries: [legacyEntry],
    } satisfies TemplateProps;
    const pagination = { page: 2, perPage: 24, total: 60, pages: 3, previous: '/en/blog', next: '/en/blog?page=3' };
    const pagedProps = { ...props, archive: { items: [card], pagination } };
    const result = await theme.render('cms/archive', pagedProps);

    assert.match(result.body, /href="\/en\/blog\/current"/);
    assert.match(result.body, /Current archive card/);
    assert.match(result.body, /Card excerpt/);
    assert.doesNotMatch(result.body, /Старая запись/);
    assert.doesNotMatch(result.head + result.body, /<script\b/i);
    const nav = navigation(result.body);
    assert.equal(attribute(nav, 'aria-label'), 'Archive pages');
    assert.deepEqual(links(nav), [
      { rel: 'prev', href: '/en/blog', label: 'Previous' },
      { rel: 'next', href: '/en/blog?page=3', label: 'Next' },
    ]);
    const currentPage = elements(nav).find((node) => attribute(node, 'aria-current') === 'page');
    assert.ok(currentPage);
    assert.equal(currentPage.tagName, 'span');
    assert.equal(serialize(currentPage).trim(), 'Page 2 of 3');

    for (const [page, previous, next, expected] of [
      [1, undefined, '/blog?page=2', { rel: 'next', href: '/blog?page=2', label: 'Далее' }],
      [3, '/blog?page=2', undefined, { rel: 'prev', href: '/blog?page=2', label: 'Назад' }],
    ] as const) {
      const localized = await theme.render('cms/archive', {
        ...pagedProps, locale: 'ru', archive: {
          items: [{ ...card, locale: 'ru' }], pagination: { ...pagination, page, previous, next },
        },
      });
      const localNav = navigation(localized.body);
      assert.equal(attribute(localNav, 'aria-label'), 'Страницы архива');
      assert.deepEqual(links(localNav), [expected]);
    }

    const invalidLinks = await theme.render('cms/archive', {
      ...pagedProps, archive: { items: [card], pagination: { ...pagination, previous: 'javascript:alert(1)', next: '//example.test/blog' } },
    });
    assert.deepEqual(links(navigation(invalidLinks.body)), []);

    for (const [items, pages] of [[[], 0], [[card], 1]] as const) {
      const shortArchive = await theme.render('cms/archive', {
        ...pagedProps, archive: { items, pagination: { page: 1, perPage: 24, total: items.length, pages } },
      });
      assert.doesNotMatch(shortArchive.body, /rel="(?:prev|next)"|aria-current="page"|Старая запись/);
    }

    const legacy = await theme.render('cms/archive', { ...props, locale: 'ru' });
    assert.match(legacy.body, /href="\/blog\/legacy"/);
    assert.match(legacy.body, /Старая запись/);
    assert.doesNotMatch(legacy.body, /aria-current="page"/);
    assert.equal(theme.manifest.archiveMode, 'paged');
    assert.equal(theme.archiveMode, 'paged');

    const root = join(outDir, 'installed');
    const oldVersion = name === 'default' ? '1.0.0' : '0.1.0';
    const old = { ...manifest, name, version: oldVersion };
    delete old.archiveMode;
    const source = 'export function render() { return { head: "", body: "old" }; }';
    const initialDir = join(root, 'default', '1.0.0');
    await mkdir(join(initialDir, 'server'), { recursive: true });
    await writeFile(join(initialDir, 'theme.json'), JSON.stringify({ ...old, name: 'default', version: '1.0.0' }));
    await writeFile(join(initialDir, 'server/index.js'), source);
    const previousZip = zip([
      { name: 'theme.json', data: JSON.stringify(old) },
      { name: 'server/index.js', data: source },
    ]);
    const host = new ThemeHost({ root, store: new MemoryThemeStore(),
      requiredTemplates: new ModuleRegistry(modules).requiredTemplates, log: { error() {} } });
    t.after(() => host.close());
    await host.init();
    if (name === 'plain') await host.install(previousZip);
    await host.activate(name);
    assert.equal(host.active().archiveMode, undefined);
    await host.install(await readFile(archive));
    assert.equal(host.active().archiveMode, 'paged');
    assert.equal(host.active().version, manifest.version);
    await host.install(previousZip);
    assert.equal(host.active().version, oldVersion);
    assert.equal(host.active().archiveMode, undefined);
  });
}
