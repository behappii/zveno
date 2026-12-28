import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { editorial } from '../modules/cms/src/editorial.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { adminEntryPath } from '../modules/cms/src/paths.ts';
import { postNavigation, renderBlogArchive } from '../modules/cms/src/public/blog.ts';
import { PostgresPublicContentStore } from '../modules/cms/src/public/store-postgres.ts';
import { alternates } from '../modules/cms/src/seo/metadata.ts';
import type { PublishedSeoEntry } from '../modules/cms/src/seo/types.ts';
import { adminPath, matchRoute } from '../packages/admin/src/lib/router.ts';
import type { Database } from '../packages/db/src/index.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';

const posts: PublishedSeoEntry[] = ['new', 'middle', 'old'].map((slug, id) => ({
  id: id + 1, title: slug.toUpperCase(), slug, locale: 'fr', type: 'post', status: 'published',
  translationGroup: slug, blocks: [], data: { excerpt: slug }, seo: { noindex: false }, publishedRevisionAt: new Date(),
}));
const store = {
  async archivePage(): Promise<never> { throw new Error('legacy themes require the full archive'); },
  async all(locale: string, type: string) {
    return posts.filter((post) => post.locale === locale && post.type === type);
  },
  async archiveTranslations(locale: string, type: string) {
    assert.deepEqual([locale, type], ['fr', 'post']);
    return [{ group: 'middle', locale: 'en' }];
  },
};

test('custom entries link to one registered editor and keep an explicit component when provided', () => {
  const product = { name: 'product', label: 'Товары', path: '/products/:slug', fields: [] };
  const custom = { path: 'content/product/:id', component: '/catalog/Product.svelte' };
  const href = adminEntryPath('product', 42);
  assert.equal(href, '/admin/cms/content/product/42');
  for (const override of [undefined, custom]) {
    const cms = createCmsModule({ entryExtension: {
      ...editorial, contentTypes: [...editorial.contentTypes, product],
      admin: { ...editorial.admin, pages: [...editorial.admin.pages, ...(override ? [override] : [])] },
    } });
    const pages = cms.admin.pages.map(page => ({ ...page, pattern: `/cms/${page.path}` }));
    for (const path of ['content/product', 'content/product/new', custom.path]) {
      assert.equal(pages.filter(page => page.path === path).length, 1, path);
    }
    assert.equal(matchRoute(pages, adminPath(href))?.route.component, override?.component ?? editorial.editorComponent);
    assert.equal(matchRoute(pages, '/cms/content/product/new')?.route.component, editorial.editorComponent);
  }
});

test('the blog archive uses the requested locale and shows the published languages of each post', async () => {
  const props: TemplateProps = {
    entry: null, locale: 'fr', site: { name: 'Site', locales: ['en', 'fr'], defaultLocale: 'en' },
    settings: {}, assetBase: '/theme',
  };
  const result = await renderBlogArchive(props, {
    assetBase: props.assetBase,
    render(template, input) {
      const { entries, translations } = input as TemplateProps;
      assert.equal(template, 'cms/archive');
      assert.deepEqual(translations?.map(({ href }) => href), ['/blog', '/fr/blog']);
      assert.deepEqual(entries?.map(({ data }) => data), [
        { excerpt: 'new', availableLocales: ['FR'] },
        { excerpt: 'middle', availableLocales: ['EN', 'FR'] },
        { excerpt: 'old', availableLocales: ['FR'] },
      ]);
      return { head: '', body: 'Archive' };
    },
  }, store, { origin: 'https://example.test' });
  assert.ok(result);
  assert.equal(result.body, 'Archive');
});

test('neighbours use bounded lookups and localized URLs, without linking pages or missing posts', async () => {
  const store = {
    async postNeighbours(entry: Pick<PublishedSeoEntry, 'id' | 'locale' | 'slug'>) {
      const index = posts.findIndex((post) => post.id === entry.id && post.locale === entry.locale && post.slug === entry.slug);
      if (index < 0) return undefined;
      return { previous: posts[index + 1], next: posts[index - 1] };
    },
  };
  assert.deepEqual(await postNavigation(posts[1], store, 'en'), {
    previous: { title: 'OLD', href: '/fr/blog/old' },
    next: { title: 'NEW', href: '/fr/blog/new' },
  });
  assert.equal((await postNavigation(posts[0], store, 'fr'))?.previous?.href, '/blog/middle');
  assert.equal((await postNavigation(posts[0], store, 'fr'))?.next, undefined);
  assert.equal((await postNavigation(posts[2], store, 'en'))?.previous, undefined);
  assert.equal(await postNavigation({ ...posts[1], type: 'page' }, store, 'en'), undefined);
  assert.equal(await postNavigation({ ...posts[1], slug: 'removed' }, store, 'en'), undefined);
});

test('public SQL looks up a published slug and never selects working copies or the full archive for navigation', async () => {
  const queries: string[] = [];
  const db = drizzle(async (query) => {
    queries.push(query);
    return { rows: [] };
  });
  const store = new PostgresPublicContentStore(db as unknown as Database, { locales: ['en', 'fr'], defaultLocale: 'en' });
  await store.find('/fr/blog/middle');
  assert.match(queries[0], /"published_slug"\s*=/);
  assert.doesNotMatch(queries[0], /"entries"\."(data|blocks|title|seo)"/);
  await postNavigation(posts[1], store, 'en');
  assert.equal(queries.length, 2);
  assert.equal(queries[1].match(/\blimit\b/gi)?.length, 2);
  assert.doesNotMatch(queries[1], /"entries"\."(data|blocks|title|seo)"/);
  await store.all('fr', 'post');
  assert.doesNotMatch(queries[2], /"entries"\."(data|blocks|title|seo)"|\blimit\b/i);
  const restricted = new PostgresPublicContentStore(db as unknown as Database, { locales: ['en'], defaultLocale: 'fr' });
  assert.equal(await restricted.find('/blog/middle'), null);
  assert.equal(await restricted.postNeighbours(posts[1]), undefined);
  assert.deepEqual(await restricted.archiveTranslations('en', 'post'), []);
  assert.equal(queries.length, 3);
});

test('one lightweight translation query supplies both language links and indexable alternates', async () => {
  const queries: string[] = [];
  const db = drizzle(async (query) => {
    queries.push(query);
    return { rows: [
      ['post', 'fr', 'published', 'bonjour', { noindex: false }],
      ['post', 'es', 'published', 'hola', { noindex: true }],
      ['post', 'en', 'published', 'hello', { noindex: false }],
    ] };
  });
  const store = new PostgresPublicContentStore(db as unknown as Database, { locales: ['en', 'fr', 'es'], defaultLocale: 'en' });
  const { translations, seoEntries } = await store.translationData('group');
  assert.equal(queries.length, 1);
  assert.doesNotMatch(queries[0], /"entries"\."(data|blocks|title|seo)"|"snapshot"\s*(,|from)/i);
  assert.deepEqual(translations.map(({ href }) => href), ['/blog/hello', '/fr/blog/bonjour', '/es/blog/hola']);
  assert.deepEqual(alternates(seoEntries, 'https://example.test', 'en').map(({ locale }) => locale), ['en', 'fr']);
});

test('a paged theme requests only the current cards and localized links with a canonical URL', async () => {
  const props: TemplateProps = {
    entry: null, locale: 'fr', site: { name: 'Site', locales: ['en', 'fr'], defaultLocale: 'en' },
    settings: {}, assetBase: '/theme',
  };
  const paged = {
    ...store,
    async all(): Promise<PublishedSeoEntry[]> { throw new Error('paged themes must not read the full archive'); },
    async archivePage(query: { locale: string; type: string; page: number; perPage: number }) {
      assert.deepEqual(query, { locale: 'fr', type: 'post', page: 2, perPage: 20 });
      return { total: 45, items: [{ ...posts[1], publishedAt: null }], translations: [{ group: 'middle', locale: 'en' }] };
    },
  };
  const result = await renderBlogArchive(props, {
    assetBase: props.assetBase,
    archiveMode: 'paged',
    render(template, input) {
      const { entries, archive, translations } = input as TemplateProps;
      assert.equal(template, 'cms/archive');
      assert.equal(entries, undefined);
      assert.deepEqual(archive?.pagination, {
        page: 2, perPage: 20, pages: 3, total: 45, previous: '/fr/blog', next: '/fr/blog?page=3',
      });
      assert.deepEqual(archive?.items[0].data.availableLocales, ['EN', 'FR']);
      assert.deepEqual(translations?.map(({ href }) => href), ['/blog', '/fr/blog']);
      return { head: '', body: 'Page 2' };
    },
  }, paged, { page: '2', origin: 'https://example.test' });
  assert.match(result!.head, /rel="canonical" href="https:\/\/example.test\/fr\/blog\?page=2"/);
  assert.doesNotMatch(result!.head, /hreflang=/);
});
