import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { PostgresPublicContentStore } from '../modules/cms/src/public/store-postgres.ts';
import { entries, revisions } from '../modules/cms/src/schema.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { schema } from '../packages/db/src/index.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };

test('public feeds read narrow projections of published revisions and limit indexable RSS posts in SQL', postgresOnly, async (t) => {
  const { url, client } = await testSchema(t);
  await runMigrations([...coreMigrations, ...createCmsModule().migrations], url);
  const statements: { query: string; params: unknown[] }[] = [];
  const db = drizzle(client, { schema, logger: { logQuery: (query, params) => statements.push({ query, params }) } });
  const revisionAt = new Date('2026-03-05T05:30:00Z');

  async function entry(slug: string, {
    locale = 'ru', type = 'post', translationGroup = randomUUID(), status = 'published', hasPublishedRevision = true,
    publishedAt = '2026-01-03T00:00:00Z' as string | null, revisionSeo = { noindex: false } as { noindex: boolean } | null,
    data = { excerpt: `Summary for ${slug}` } as Record<string, unknown>,
  } = {}) {
    const title = `Published ${slug}`;
    const [{ id }] = await db.insert(entries).values({
      type, locale, translationGroup, slug: `draft-${slug}`, title: `Working ${slug}`, status,
      publishedAt: publishedAt === null ? null : sql`${publishedAt}::timestamptz`,
      seo: { noindex: !revisionSeo?.noindex }, data: { excerpt: `Working summary for ${slug}` },
    }).returning({ id: entries.id });
    if (hasPublishedRevision) {
      const [revision] = await db.insert(revisions).values({
        entryId: id, version: 1, action: 'publish', createdAt: revisionAt,
        snapshot: {
          schemaVersion: 1, title, slug, data, termIds: [], seo: revisionSeo ?? { noindex: false },
          blocks: [{ type: 'rich-text', version: 1, props: { body: 'Published body '.repeat(512) } }],
        },
      }).returning({ id: revisions.id });
      if (revisionSeo === null) await db.update(revisions).set({ snapshot: sql`${revisions.snapshot} - 'seo'` }).where(eq(revisions.id, revision.id));
      await db.update(entries).set({ publishedRevisionId: revision.id, publishedSlug: slug }).where(eq(entries.id, id));
    }
    return {
      rss: { id, type, locale, title, slug, publishedAt: publishedAt === null ? null : new Date(publishedAt),
        excerpt: typeof data.excerpt === 'string' ? data.excerpt : '' },
      sitemap: { id, type, locale, slug, translationGroup, publishedRevisionAt: revisionAt },
    };
  }

  const oldest = await entry('oldest', { publishedAt: '2026-01-01T00:00:00Z' });
  const boundaryFirst = await entry('boundary-first', { publishedAt: '2026-01-02T00:00:00.123999Z' });
  const boundaryLast = await entry('boundary-last', { publishedAt: '2026-01-02T00:00:00.123100Z' });
  const regular = [];
  for (let i = 0; i < 47; i++) regular.push(await entry(`regular-${i}`));
  const headFirst = await entry('head-first', { publishedAt: '2026-01-04T00:00:00.456999Z', data: { excerpt: 25 } });
  const headLast = await entry('head-last', { publishedAt: '2026-01-04T00:00:00.456123Z', data: { excerpt: '{"text":"Summary"}' } });
  await db.insert(revisions).values({
    entryId: headLast.rss.id, version: 2, action: 'update', createdAt: new Date('2026-03-06T05:30:00Z'),
    snapshot: {
      schemaVersion: 1, title: 'Updated working title', slug: 'updated-working-slug', blocks: [], termIds: [],
      seo: { noindex: true }, data: { excerpt: 'Updated working summary' },
    },
  });
  const enDated = await entry('en-dated', { locale: 'en', translationGroup: headLast.sitemap.translationGroup,
    publishedAt: '1969-12-31T23:59:59.999900Z', revisionSeo: null, data: {} });
  const enUndatedFirst = await entry('en-undated-first', { locale: 'en', publishedAt: null, data: { excerpt: null } });
  const enUndatedLast = await entry('en-undated-last', { locale: 'en', publishedAt: null, data: { excerpt: { text: 'Summary' } } });
  const page = await entry('page', { type: 'page', translationGroup: headLast.sitemap.translationGroup });
  await entry('de-post', { locale: 'de', translationGroup: headLast.sitemap.translationGroup });
  await entry('custom', { type: 'event', locale: 'en', translationGroup: headLast.sitemap.translationGroup });
  await entry('draft', { status: 'draft', publishedAt: '2026-01-06T00:00:00Z' });
  await entry('review', { status: 'review', publishedAt: '2026-01-06T00:00:00Z' });
  await entry('no-revision', { hasPublishedRevision: false, publishedAt: '2026-01-06T00:00:00Z' });
  await entry('noindex-post', { revisionSeo: { noindex: true }, publishedAt: '2026-01-06T00:00:00Z' });
  await entry('es-noindex', { locale: 'es', translationGroup: headLast.sitemap.translationGroup, revisionSeo: { noindex: true } });
  const noindexPage = await entry('noindex-page', { type: 'page', revisionSeo: { noindex: true } });
  const enPage = await entry('en-page', { type: 'page', locale: 'en', translationGroup: noindexPage.sitemap.translationGroup });

  const store = new PostgresPublicContentStore(db, { locales: ['en', 'ru', 'es'], defaultLocale: 'ru', types: ['page', 'post', 'event'] });
  statements.length = 0;
  assert.deepEqual(await store.rssEntries('ru'), [headLast, headFirst, ...[...regular].reverse(), boundaryLast].map(({ rss }) => rss));
  assert.equal(statements.length, 1);
  const [rssStatement] = statements;
  const limit = /\blimit (?:\$(\d+)|(\d+))\s*$/i.exec(rssStatement.query);
  assert.ok(limit, rssStatement.query);
  assert.equal(limit[1] ? rssStatement.params[Number(limit[1]) - 1] : Number(limit[2]), 50);
  assert.doesNotMatch(rssStatement.query, /"snapshot"(?!\s*->)|"data"|"seo"|\bblocks\b/i);
  assert.match(rssStatement.query, /->>'title'/i);
  assert.match(rssStatement.query, /->>'slug'/i);
  assert.match(rssStatement.query, /->'data'->>'excerpt'/i);
  assert.match(rssStatement.query, /'noindex'/i);
  assert.deepEqual(await store.rssEntries('en'), [enDated, enUndatedLast, enUndatedFirst].map(({ rss }) => rss));

  statements.length = 0;
  const sitemap = [oldest, boundaryFirst, boundaryLast, ...regular, headFirst, headLast, enDated, enUndatedFirst, enUndatedLast, page, enPage]
    .map((item) => item.sitemap);
  assert.deepEqual(await store.sitemapEntries(), sitemap);
  assert.equal(statements.length, 1);
  const [sitemapStatement] = statements;
  assert.doesNotMatch(sitemapStatement.query, /"snapshot"(?!\s*->)|['"](?:data|title)['"]|"seo"|\bblocks\b|\blimit\b/i);
  assert.match(sitemapStatement.query, /->>'slug'/i);
  assert.match(sitemapStatement.query, /'noindex'/i);

  statements.length = 0;
  const firstId = headFirst.sitemap.id;
  const lastId = headLast.sitemap.id;
  const headGroup = [headLast.sitemap, enDated.sitemap, page.sitemap];
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId, lastId }), [headFirst.sitemap, ...headGroup]);
  assert.equal(statements.length, 1);
  const [rangeStatement] = statements;
  assert.doesNotMatch(rangeStatement.query, /"snapshot"(?!\s*->)|['"](?:data|title)['"]|"seo"|\bblocks\b/i);
  assert.match(rangeStatement.query, /'noindex'/i);
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId: lastId, lastId }), headGroup);
  const hiddenId = noindexPage.sitemap.id;
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId: hiddenId, lastId: hiddenId }), []);
  const missingId = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId: missingId, lastId: missingId }), []);

  const pagesOnly = new PostgresPublicContentStore(db, { locales: ['ru'], defaultLocale: 'ru', types: ['page'] });
  const defaultTypes = new PostgresPublicContentStore(db, { locales: ['ru'], defaultLocale: 'ru' });
  const customOnly = new PostgresPublicContentStore(db, { locales: ['ru'], defaultLocale: 'ru', types: ['event'] });
  const noLocales = new PostgresPublicContentStore(db, { locales: [], defaultLocale: 'ru' });
  assert.deepEqual(await pagesOnly.sitemapEntries(), [page.sitemap]);
  assert.deepEqual(await defaultTypes.sitemapEntries(), sitemap.filter((item) => item.locale === 'ru'));

  statements.length = 0;
  assert.deepEqual(await store.rssEntries('de'), []);
  assert.deepEqual(await pagesOnly.rssEntries('ru'), []);
  assert.deepEqual(await customOnly.sitemapEntries(), []);
  assert.deepEqual(await noLocales.sitemapEntries(), []);
  assert.deepEqual(await store.sitemapEntries({ locale: 'de', firstId, lastId }), []);
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId: lastId, lastId: firstId }), []);
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId: 0, lastId }), []);
  assert.deepEqual(await store.sitemapEntries({ locale: 'ru', firstId, lastId: lastId + 0.5 }), []);
  assert.deepEqual(statements, []);
});
