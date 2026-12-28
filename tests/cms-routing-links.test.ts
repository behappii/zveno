import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import Fastify from 'fastify';
import type { Database } from '@zveno/db';
import type { PublicModuleContext } from '@zveno/module-kit';
import { registerTaxonomyRoutes } from '../modules/cms/src/public/taxonomies.ts';
import { backfillExtraSearchIndex } from '../modules/cms/src/search/backfill.ts';
import { syncSearchEntry } from '../modules/cms/src/search/indexing.ts';
import { PostgresSearchStore } from '../modules/cms/src/search/store-postgres.ts';
import { createSeoFeeds } from '../modules/cms/src/seo/feeds.ts';
import { buildMetadata } from '../modules/cms/src/seo/metadata.ts';
import type { PublishedSeoEntry } from '../modules/cms/src/seo/types.ts';
import { buildSitemap } from '../modules/cms/src/seo/xml.ts';
import { createSiteService } from '../modules/cms/src/site/service.ts';
import { createTermService } from '../modules/cms/src/taxonomies/service.ts';
import type { TermStore } from '../modules/cms/src/taxonomies/store.ts';

const origin = 'https://site.test';
const config = {
  locales: ['ru', 'en', 'fr', 'de'], defaultLocale: 'ru',
  routes: [{ name: 'product', path: '/products/:slug' }],
};
const publishedRevisionAt = new Date('2026-03-14T01:02:03.456Z');
const product: PublishedSeoEntry = {
  id: 1, type: 'product', locale: 'ru', slug: 'camera', translationGroup: 'product',
  status: 'published', title: 'Camera', data: {}, blocks: [], seo: { noindex: false }, publishedRevisionAt,
};
const translated = { ...product, id: 2, locale: 'en', slug: 'photo-camera' };
const post = { ...product, id: 3, type: 'post', translationGroup: 'post' };
const page = { ...product, id: 4, type: 'page', translationGroup: 'page' };
const collections = [{ name: 'collection', hierarchical: true, contentTypes: ['post', 'product'] }];

const taxonomyContext = {
  site: { ...config, name: 'Site' },
  public: { async forRequest() { return { assetBase: '/theme' }; } },
} as unknown as PublicModuleContext;
const taxonomyStore = {
  ...config,
  async siteData() {
    return {
      values: { 'site.name': 'Site', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '' },
      menus: { header: [], footer: [] },
    };
  },
};

test('taxonomy archives use the configured definitions and only query active types', async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const queries: unknown[][] = [];
  const term = [9, 'collection', 'en', 'collection-group', 'outdoors', 'Outdoors', null];
  const tx = drizzle(async (sql, params) => {
    queries.push(params);
    if (sql.includes('count(*)')) return { rows: [[0]] };
    if (sql.includes('from "terms"')) return { rows: [term] };
    return { rows: [] };
  });
  const db = { transaction: (work: (transaction: typeof tx) => unknown) => work(tx) } as unknown as Database;
  const store = { ...taxonomyStore, taxonomies: collections };
  registerTaxonomyRoutes(app, taxonomyContext, db, store);

  const archive = await app.inject('/en/collection/outdoors');
  assert.equal(archive.statusCode, 200, archive.body);
  assert.match(archive.body, /<h1[^>]*>Outdoors<\/h1>/);
  assert.deepEqual(queries[1], ['published', 'en', 'product', 9]);
  assert.deepEqual(queries[2], ['published', 'en', 'product', 9, 20]);
  assert.equal(app.hasRoute({ method: 'GET', url: '/category/*' }), false);
});

test('an empty taxonomy list disables archive routes while omission keeps the defaults', async (t) => {
  for (const taxonomies of [[], undefined]) {
    const app = Fastify();
    t.after(() => app.close());
    const db = {} as Database;
    const store = { ...taxonomyStore, taxonomies };
    registerTaxonomyRoutes(app, taxonomyContext, db, store);
    assert.equal(app.hasRoute({ method: 'GET', url: '/category/*' }), taxonomies === undefined);
  }
});

test('term service validates list and direct access against the configured taxonomy definitions', async () => {
  const term = { id: 9, taxonomy: 'collection', locale: 'en', translationGroup: 'collection-group', slug: 'outdoors', name: 'Outdoors', parentId: null };
  const store: TermStore = {
    async find() { return term; },
    async list(scope) { assert.deepEqual(scope, { taxonomy: 'collection', locale: 'en' }); return [term]; },
    async mutate() { throw new Error('unexpected write'); },
  };
  const service = createTermService(store, config.locales, collections);
  assert.deepEqual(await service.list({ taxonomy: 'collection', locale: 'en' }), [term]);
  assert.deepEqual(await service.find(term.id), term);
  assert.throws(() => service.list({ taxonomy: 'category', locale: 'en' }), { status: 422 });
  const disabled = createTermService(store, config.locales, []);
  await assert.rejects(() => disabled.find(term.id), { status: 404 });
});

test('canonical and indexable alternates use the configured path for each locale', () => {
  const noindex = { ...product, locale: 'fr', seo: { noindex: true } };
  const settings = {
    ...config, name: 'Site', description: '',
    translations: [product, translated, noindex, { ...product, locale: 'de', status: 'draft' }],
  };
  const metadata = buildMetadata(translated, settings, origin);
  assert.equal(metadata.canonical, `${origin}/en/products/photo-camera`);
  assert.deepEqual(metadata.alternates, [
    { locale: 'ru', href: `${origin}/products/camera` },
    { locale: 'en', href: `${origin}/en/products/photo-camera` },
  ]);
  assert.equal(buildMetadata(post, settings, origin).canonical, `${origin}/blog/camera`);
  assert.equal(buildMetadata(page, settings, origin).canonical, `${origin}/camera`);
  const hidden = buildMetadata(noindex, settings, origin);
  assert.equal(hidden.noindex, true);
  assert.deepEqual(hidden.alternates, []);
});

test('sitemap links distinguish entries sharing a slug and RSS keeps the post path', async () => {
  const feeds = createSeoFeeds({
    ...config, origin, settings: { async getMany() { return {}; } },
    store: {
      async sitemapEntries() { return [product, translated, post, page]; },
      async rssEntries() { return [{ ...post, excerpt: '', publishedAt: null }]; },
    },
  });
  const lastmod = publishedRevisionAt.toISOString();
  const loc = `${origin}/products/camera`;
  const blog = `${origin}/blog/camera`;
  const standalone = `${origin}/camera`;
  const alternates = [
    { locale: 'ru', href: loc }, { locale: 'en', href: `${origin}/en/products/photo-camera` },
  ];
  assert.equal(await feeds.sitemap('ru'), buildSitemap([
    { loc, lastmod, alternates },
    { loc: blog, lastmod, alternates: [{ locale: 'ru', href: blog }] },
    { loc: standalone, lastmod, alternates: [{ locale: 'ru', href: standalone }] },
  ]));
  assert.equal(await feeds.sitemap('en'), buildSitemap([{ loc: alternates[1].href, lastmod, alternates }]));
  const rss = await feeds.rss('ru');
  assert.ok(rss?.includes(`<link>${blog}</link>`));
  assert.ok(!rss?.includes(loc));
});

test('search links resolve the published snapshot slug in its own type and locale', async () => {
  const rows = [translated, post, page].map((entry) => ({
    total: 3, type: entry.type, locale: 'en', snapshot: { slug: translated.slug, title: entry.title, blocks: [] },
  }));
  let queries = 0;
  const db = { async execute() { queries++; return rows; } } as unknown as Database;
  const search = new PostgresSearchStore(db, { ...config, types: ['page', 'post', 'product'] });
  const result = await search.search({ locale: 'en', q: 'camera', page: 1, perPage: 20 });
  assert.equal(result.total, 3);
  assert.deepEqual(result.items.map(({ href }) => href), [
    '/en/products/photo-camera', '/en/blog/photo-camera', '/en/photo-camera',
  ]);
  assert.equal(queries, 1);
});

test('search indexing upserts published custom entries and removes noindex entries', async () => {
  const queries: string[] = [];
  let noindex = false;
  const db = drizzle(async (sql) => {
    queries.push(sql);
    if (!sql.startsWith('select')) return { rows: [] };
    const snapshot = { title: translated.title, blocks: [], seo: { noindex } };
    return { rows: [[translated.locale, translated.status, 12, snapshot]] };
  });
  await syncSearchEntry(db as unknown as Database, translated.id);
  assert.match(queries[1], /^insert into "entry_search".*on conflict .* do update/);

  noindex = true;
  await syncSearchEntry(db as unknown as Database, translated.id);
  assert.match(queries[3], /^delete from "entry_search" where/);
  assert.equal(queries.length, 4);
});

test('custom search backfill selects only published extra types with a missing or outdated document', async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [{ namespace: 'test' }] };
    if (sql.includes('order by')) return { rows: params[0] === 0 ? [[product.id]] : [] };
    if (sql.includes('inner join')) return { rows: [[product.locale, product.status, 12, product]] };
    return { rows: [] };
  });
  await backfillExtraSearchIndex(db as unknown as Database);
  assert.match(queries[0].sql, /pg_advisory_xact_lock/);
  assert.match(queries[1].sql, /"entries"\."type" not in \(\$\d+, \$\d+\)/);
  assert.match(queries[1].sql, /"entries"\."status" = \$\d+/);
  assert.match(queries[1].sql, /not exists \(select .* from "entry_search"/);
  assert.match(queries[1].sql, /"entry_search"\."revision_id" = "entries"\."published_revision_id"/);
  assert.deepEqual(queries[1].params, [0, 'page', 'post', 'published', 200]);
  assert.deepEqual(queries[2].params, [product.id]);
  assert.match(queries[3].sql, /^insert into "entry_search"/);
  assert.deepEqual(queries[4].params, [product.id, 'page', 'post', 'published', 200]);
});

test('menu entry links share a published lookup and retain their localized type paths', async () => {
  const rows = [translated, { ...page, locale: 'en', slug: translated.slug }];
  const link = (entryId: number, label: string) => ({ id: label, label, target: { kind: 'entry', entryId } });
  let queries = 0;
  const service = createSiteService({
    ...config,
    settings: {
      async getMany() {
        return {
          'cms.menu.header': [link(translated.id, 'Product'), link(page.id, 'Page')],
          'cms.menu.footer': [link(translated.id, 'Product again')],
        };
      },
      async setMany() { throw new Error('unexpected write'); },
    },
    entries: {
      async findByIds() { throw new Error('unexpected lookup'); },
      async findPublishedByIds(ids, locale) {
        queries++;
        assert.deepEqual(ids, [translated.id, page.id]);
        assert.equal(locale, 'en');
        return rows;
      },
    },
  });
  assert.deepEqual((await service.resolve('en')).menus, {
    header: [
      { label: 'Product', href: '/en/products/photo-camera' },
      { label: 'Page', href: '/en/photo-camera' },
    ],
    footer: [{ label: 'Product again', href: '/en/products/photo-camera' }],
  });
  assert.equal(queries, 1);
});
