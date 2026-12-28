import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { entries, revisions } from '../modules/cms/src/schema.ts';
import { createSiteService } from '../modules/cms/src/site/service.ts';
import { PostgresSiteEntryReader } from '../modules/cms/src/site/store-postgres.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { schema } from '../packages/db/src/index.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { PostgresSettingsStore } from '../packages/kernel/src/settings/store-postgres.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };

test('reading and saving both CMS menus takes one settings query and at most one entry query', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations([...coreMigrations, ...createCmsModule().migrations], url);
  const queries: string[] = [];
  const db = drizzle(client, { schema, logger: { logQuery: query => queries.push(query) } });
  const settings = new PostgresSettingsStore(db);
  const service = createSiteService({
    settings, entries: new PostgresSiteEntryReader(db, ['page', 'post']), locales: ['ru', 'en'], defaultLocale: 'ru',
  });
  const rows = await db.insert(entries).values(Array.from({ length: 100 }, (_, i) => ({
    type: 'post', locale: 'en', translationGroup: randomUUID(), status: 'published',
    title: `Post ${i}`, slug: `draft-${i}`,
  }))).returning({ id: entries.id });
  await db.insert(revisions).values(rows.map(({ id }) => ({
    entryId: id, version: 1, action: 'publish' as const,
    snapshot: {
      schemaVersion: 1 as const, title: 'Published', slug: `live-${id}`, data: {}, termIds: [], seo: { noindex: true },
      blocks: [{ type: 'rich-text', version: 1, props: { body: 'Private to the renderer '.repeat(512) } }],
    },
  })));
  await db.update(entries).set({
    publishedRevisionId: revisions.id, publishedSlug: sql`${revisions.snapshot}->>'slug'`,
  }).from(revisions).where(eq(entries.id, revisions.entryId));

  const values = { 'site.name': 'English', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '' };
  const link = (entryId: number, position: number) => ({
    id: String(position), label: `Link ${position}`, target: { kind: 'entry' as const, entryId },
  });
  const counts = [];
  let projection = '';
  for (const size of [0, 20, 100]) {
    const items = rows.slice(0, size).reverse().map(({ id }, index) => link(id, index));
    const menus = { header: items.slice(0, size / 2), footer: items.slice(size / 2) };
    queries.length = 0;
    await service.set('en', { values, menus });
    const save = queries.length;
    queries.length = 0;
    const data = await service.resolve('en');
    counts.push({ size, save, resolve: queries.length });
    if (size) projection = queries.find(query => query.includes('"revisions"')) ?? '';
    const expected = (item: typeof items[number]) => ({ label: item.label, href: `/en/blog/live-${item.target.entryId}` });
    assert.deepEqual(data, { values, menus: { header: menus.header.map(expected), footer: menus.footer.map(expected) } });
  }
  assert.deepEqual(counts, [
    { size: 0, save: 1, resolve: 1 },
    { size: 20, save: 2, resolve: 2 },
    { size: 100, save: 2, resolve: 2 },
  ]);
  assert.match(projection, /"snapshot"\s*->>\s*'slug'/);
  assert.doesNotMatch(projection, /"snapshot"(?!\s*->>)|"blocks"|"data"/);

  const [draft, foreign, hidden] = await db.insert(entries).values(['draft', 'other-language', 'unknown-type'].map(slug => ({
    type: slug === 'unknown-type' ? 'event' : 'page', locale: slug === 'other-language' ? 'ru' : 'en',
    translationGroup: randomUUID(), slug, title: slug,
  }))).returning({ id: entries.id });
  const header = [link(draft.id, 0), link(rows[0].id, 1)];
  const footer = [link(rows[0].id, 2)];
  await service.set('en', { values, menus: { header, footer } });
  for (const id of [foreign.id, hidden.id, 2147483647]) {
    await assert.rejects(service.set('en', { values, menus: { header, footer: [link(id, 3)] } }), { status: 422 });
  }
  assert.deepEqual((await service.get('en')).menus, { header, footer });
  const href = `/en/blog/live-${rows[0].id}`;
  assert.deepEqual((await service.resolve('en')).menus, {
    header: [{ label: 'Link 1', href }], footer: [{ label: 'Link 2', href }],
  });
  await db.update(entries).set({ status: 'draft' }).where(eq(entries.id, rows[0].id));
  assert.deepEqual((await service.resolve('en')).menus, { header: [], footer: [] });
});
