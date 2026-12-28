import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { schema } from '../packages/db/src/index.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { PostgresPublicContentStore } from '../modules/cms/src/public/store-postgres.ts';
import { entries, revisions } from '../modules/cms/src/schema.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };

test('the public archive reads only the selected page of published cards and their translations', postgresOnly, async (t) => {
  const { url, client } = await testSchema(t);
  await runMigrations([...coreMigrations, ...createCmsModule().migrations], url);
  const statements: { query: string; params: unknown[] }[] = [];
  const db = drizzle(client, { schema, logger: { logQuery: (query, params) => statements.push({ query, params }) } });
  const tiedDate = new Date('2026-01-02T00:00:00Z');

  async function entry(slug: string, {
    locale = 'ru', type = 'post', translationGroup = randomUUID(), publishedAt = tiedDate as Date | null,
    status = 'published', hasPublishedRevision = true,
  } = {}) {
    const title = `Published ${slug}`;
    const data = { kind: 'Article', excerpt: `Published summary for ${slug}` };
    const [row] = await db.insert(entries).values({
      type, locale, translationGroup, slug: `draft-${slug}`, title: `Working ${slug}`,
      status, publishedAt, data: { kind: 'Draft', excerpt: `Working summary for ${slug}` },
    }).returning({ id: entries.id });
    if (hasPublishedRevision) {
      const [revision] = await db.insert(revisions).values({
        entryId: row.id, version: 1, action: 'publish',
        snapshot: {
          schemaVersion: 1, title, slug, data, termIds: [], seo: { noindex: false },
          blocks: [{ type: 'rich-text', version: 1, props: { body: 'Published body '.repeat(512) } }],
        },
      }).returning({ id: revisions.id });
      await db.update(entries).set({ publishedRevisionId: revision.id, publishedSlug: slug }).where(eq(entries.id, row.id));
    }
    return { id: row.id, type, locale, translationGroup, publishedAt, slug, title, data };
  }

  const oldest = await entry('oldest', { publishedAt: new Date('2026-01-01T00:00:00Z') });
  const firstTie = await entry('first-tie');
  const middleTie = await entry('middle-tie');
  const lastTie = await entry('last-tie');
  const undated = await entry('undated', { publishedAt: null });
  const english = await entry('middle-en', { locale: 'en', translationGroup: middleTie.translationGroup });
  await entry('middle-fr', { locale: 'fr', translationGroup: middleTie.translationGroup });
  await entry('middle-ja', { locale: 'ja', translationGroup: middleTie.translationGroup });
  await entry('middle-es-draft', { locale: 'es', translationGroup: middleTie.translationGroup, status: 'draft', hasPublishedRevision: false });
  await entry('middle-es-page', { locale: 'es', type: 'page', translationGroup: middleTie.translationGroup });
  await entry('last-tie-en', { locale: 'en', translationGroup: lastTie.translationGroup });
  await entry('first-tie-en-unpublished', { locale: 'en', translationGroup: firstTie.translationGroup, status: 'draft' });
  await entry('first-tie-fr-without-revision', { locale: 'fr', translationGroup: firstTie.translationGroup, hasPublishedRevision: false });
  await entry('ru-draft', { status: 'draft', hasPublishedRevision: false, publishedAt: null });
  await entry('ru-without-revision', { hasPublishedRevision: false, publishedAt: null });
  await entry('ru-page', { type: 'page', publishedAt: null });

  const store = new PostgresPublicContentStore(db, { locales: ['ru', 'en', 'fr', 'es'], defaultLocale: 'ru', types: ['post'] });
  const query = { locale: 'ru', type: 'post', perPage: 2 };

  statements.length = 0;
  const first = await store.archivePage({ ...query, page: 1 });
  assert.deepEqual(first, {
    items: [undated, lastTie], total: 5, translations: [{ group: lastTie.translationGroup, locale: 'en' }],
  });
  const firstQueries = statements.filter(({ query }) => /^select\b/i.test(query));
  assert.equal(firstQueries.length, 2);
  const [countQuery, pageQuery] = firstQueries;
  assert.doesNotMatch(countQuery.query, /revisions|snapshot|blocks/i);
  assert.match(pageQuery.query, /\bfrom \(select .*\blimit \$\d+.*\) "[\w_]+" inner join "revisions"/i);
  assert.doesNotMatch(pageQuery.query, /\bblocks\b|"snapshot"(?!\s*->)/i);

  statements.length = 0;
  const second = await store.archivePage({ ...query, page: 2 });
  assert.deepEqual(second, {
    items: [middleTie, firstTie], total: 5,
    translations: [{ group: middleTie.translationGroup, locale: 'en' }, { group: middleTie.translationGroup, locale: 'fr' }],
  });
  const secondQueries = statements.filter(({ query }) => /^select\b/i.test(query));
  assert.equal(secondQueries.length, firstQueries.length);
  const secondPage = secondQueries[1];
  const bounds = /\blimit \$(\d+) offset \$(\d+)/i.exec(secondPage.query);
  assert.ok(bounds);
  assert.deepEqual(bounds.slice(1).map((position) => secondPage.params[Number(position) - 1]), [2, 2]);

  statements.length = 0;
  const singleLanguage = new PostgresPublicContentStore(db, { locales: ['ru'], defaultLocale: 'ru' });
  assert.deepEqual(await singleLanguage.archivePage({ ...query, perPage: 5, page: 1 }), {
    items: [undated, lastTie, middleTie, firstTie, oldest], total: 5, translations: [],
  });
  assert.equal(statements.filter(({ query }) => /^select\b/i.test(query)).length, firstQueries.length);

  assert.deepEqual(await store.archivePage({ ...query, page: 3 }), { items: [oldest], total: 5, translations: [] });
  const outside = { items: [], total: 5, translations: [] };
  assert.deepEqual(await store.archivePage({ ...query, page: 4 }), outside);
  assert.deepEqual(await store.archivePage({ ...query, perPage: 1, page: Number.MAX_SAFE_INTEGER }), outside);
  const en = await store.archivePage({ ...query, locale: 'en', perPage: 1, page: 2 });
  assert.deepEqual(en, {
    items: [english], total: 2,
    translations: [{ group: middleTie.translationGroup, locale: 'fr' }, { group: middleTie.translationGroup, locale: 'ru' }],
  });
  const empty = { items: [], total: 0, translations: [] };
  assert.deepEqual(await store.archivePage({ ...query, locale: 'es', page: 1 }), empty);
  statements.length = 0;
  assert.deepEqual(await store.archivePage({ ...query, locale: 'ja', page: 1 }), empty);
  assert.deepEqual(await store.archivePage({ ...query, type: 'page', page: 1 }), empty);
  for (const invalid of [{ page: 0 }, { page: 1.5 }, { perPage: 0 }, { page: Number.MAX_SAFE_INTEGER }]) {
    await assert.rejects(store.archivePage({ ...query, page: 1, ...invalid }), /Invalid public pagination/);
  }
  assert.deepEqual(statements, []);
});
