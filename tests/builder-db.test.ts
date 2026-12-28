import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createUser } from '../packages/db/src/index.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { builderMigrations } from '../modules/builder/src/schema.ts';
import { PostgresBuilderStore } from '../modules/builder/src/store-postgres.ts';
import { testSchema } from './helpers/database.ts';

test('migrations are repeatable and concurrent saves preserve the published revision across connections', {
  skip: process.env.TEST_BUILDER_DB !== '1',
}, async (t) => {
  const { url, connect } = await testSchema(t);
  const migrations = [...coreMigrations, ...builderMigrations];
  await runMigrations(migrations, url);
  await runMigrations(migrations, url);
  const a = connect();
  const b = connect();
  const key = 'page-' + randomUUID();
  const email = key + '@example.test';
  const first = new PostgresBuilderStore(a);
  const second = new PostgresBuilderStore(b);
  const user = await createUser(a, { email, role: 'admin', passwordHash: null });
  const document = { schemaVersion: 1 as const, roots: [] };
  const page = { key, kind: 'page' as const, locale: 'ru', title: 'Initial', document };
  const initial = await first.create(page, user.id);
  const { document: _document, ...summary } = initial;
  assert.deepEqual((await second.list()).find((item) => item.id === initial.id), summary);
  assert.equal(initial.revision, 1);
  assert.equal(await first.published('page', key, 'ru'), null);
  await assert.rejects(second.create(page, user.id), { status: 409 });
  await first.publish(initial.id, 1, user.id);
  const saves = await Promise.allSettled([
    first.save(initial.id, 1, document, 'A', user.id),
    second.save(initial.id, 1, document, 'B', user.id),
  ]);
  assert.equal(saves.filter((s) => s.status === 'fulfilled').length, 1);
  assert.equal(saves.find((s) => s.status === 'rejected')?.reason.status, 409);
  await assert.rejects(first.publish(initial.id, 1, user.id), { status: 409 });
  const store = new PostgresBuilderStore(connect());
  const latest = await store.get(initial.id);
  assert.ok(latest && ['A', 'B'].includes(latest.title));
  assert.equal(latest.revision, 2);
  assert.deepEqual(latest.document, document);
  assert.equal(latest.publishedRevision, 1);
  assert.equal((await store.published('page', key, 'ru'))?.title, 'Initial');
  assert.equal(await store.published('page', key, 'en'), null);
  assert.equal(await store.published('template', key, 'ru'), null);
  await store.publish(initial.id, 2, user.id);
  assert.equal((await store.published('page', key, 'ru'))?.title, latest.title);
  const withImage = (mediaId: number) => ({
    ...document, roots: [{ id: randomUUID(), type: 'cards/list', version: 1, props: { items: [{ image: { mediaId } }] } }],
  });
  await store.save(initial.id, 2, withImage(41), 'Published', user.id);
  await store.publish(initial.id, 3, user.id);
  await store.save(initial.id, 3, withImage(42), 'Draft', user.id);
  const usages = async (id: number) => (await store.findByMediaId(id)).filter((item) => item.id === initial.id);
  const expected = [{ id: initial.id, title: 'Draft', locale: 'ru', key, kind: 'page' }];
  assert.deepEqual(await usages(41), expected);
  assert.deepEqual(await usages(42), expected);
  await store.publish(initial.id, 4, user.id);
  assert.deepEqual(await usages(41), []);
});
