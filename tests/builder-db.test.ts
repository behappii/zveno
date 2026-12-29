import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createUser, media } from '../packages/db/src/index.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { PostgresMediaStore } from '../packages/kernel/src/media/store-postgres.ts';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import { defineModule, type MediaServices } from '../packages/module-kit/src/index.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { builderMigrations } from '../modules/builder/src/schema.ts';
import { PostgresBuilderStore } from '../modules/builder/src/store-postgres.ts';
import { siteConfig } from '../site.config.ts';
import { testSchema } from './helpers/database.ts';

const images = [41, 42, 43, 44].map((id) => ({
  id, key: `${id}.png`, originalName: `${id}.png`, mime: 'image/png', size: 10, width: 1, height: 1,
}));

test('migrations are repeatable and concurrent saves preserve the published revision across connections', {
  skip: process.env.TEST_BUILDER_DB !== '1',
}, async (t) => {
  const { url, connect } = await testSchema(t);
  const migrations = [...coreMigrations, ...builderMigrations];
  await runMigrations(migrations, url);
  await runMigrations(migrations, url);
  const a = connect();
  const b = connect();
  await a.insert(media).values(images);
  const mediaStore = new PostgresMediaStore(a);
  const services: Pick<MediaServices, 'exists'> = {
    exists: (ids, options) => mediaStore.existingIds(ids, options?.transaction),
  };
  const key = 'page-' + randomUUID();
  const email = key + '@example.test';
  const first = new PostgresBuilderStore(a, services);
  const second = new PostgresBuilderStore(b, services);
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
  const store = new PostgresBuilderStore(connect(), services);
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
  assert.deepEqual(await usages(41), expected);
  const legacyImage = {
    ...document, roots: [{ id: randomUUID(), type: 'legacy/hero', version: 99, props: { imageMediaId: 404 } }],
  };
  await assert.rejects(store.save(initial.id, 4, legacyImage, 'Missing', user.id), { status: 400 });
});

test('withBuilder locks nested media on create and save, preserving unchanged unavailable blocks', {
  skip: process.env.TEST_BUILDER_DB !== '1',
}, async (t) => {
  const { url, connect, client } = await testSchema(t);
  await runMigrations([...coreMigrations, ...builderMigrations], url);
  const db = connect();
  await db.insert(media).values(images);
  const email = 'builder@example.test';
  const password = 'builder-test-password';
  await createUser(db, { email, role: 'admin', passwordHash: await hashPassword(password) });
  const provider = defineModule({
    name: 'cards', version: '1', blocks: { list: resolve('modules/builder/blocks/Heading.svelte') },
    builder: { blocks: [{
      name: 'list', label: 'Карточки', category: 'Основные', version: 1,
      fields: [{ type: 'group', name: 'items', label: 'Карточки', fields: [
        { type: 'image', name: 'image', label: 'Фотография' },
      ] }],
    }] },
  });
  const mediaStore = new PostgresMediaStore(db);
  const checked: number[][] = [];
  const existing = mediaStore.existingIds.bind(mediaStore);
  mediaStore.existingIds = async (ids, transaction) => {
    assert.ok(transaction);
    checked.push([...ids]);
    const found = await existing(ids, transaction);
    // A competing deletion must wait until the builder revision commits.
    for (const id of found) {
      await assert.rejects(client`SELECT id FROM media WHERE id = ${id} FOR UPDATE NOWAIT`, { code: '55P03' });
    }
    return found;
  };
  const origin = 'http://example.test';
  const storage = new DiskStorage(resolve(tmpdir(), randomUUID()));
  const { app } = await createApp({ ...siteConfig, modules: withBuilder([provider]) }, {
    database: { db, close: async () => {} }, mediaStore, storage, logger: false, adminDir: null,
    env: { publicOrigin: origin, production: false, trustProxy: false },
  });
  t.after(() => app.close());
  const login = await app.inject({
    method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { email, password },
  });
  assert.equal(login.statusCode, 200, login.body);
  const cookie = login.cookies.find(({ name }) => name === 'zveno_session');
  assert.ok(cookie);
  const headers = { origin, cookie: `zveno_session=${cookie.value}`, 'x-csrf-token': login.json().csrfToken };
  const cards = (mediaId: number) => ({
    id: randomUUID(), type: 'cards/list', version: 1, props: { items: [{ image: { mediaId } }, { image: { mediaId } }] },
  });
  const section = (mediaId: number) => ({
    id: randomUUID(), type: 'builder/section', version: 1, props: {}, children: [cards(mediaId)],
  });
  const create = (mediaId: number) => app.inject({
    method: 'POST', url: '/api/builder/documents', headers,
    payload: { kind: 'page', key: 'test', locale: 'ru', title: 'Test', document: { schemaVersion: 1, roots: [section(mediaId)] } },
  });
  const missing = await create(404);
  assert.equal(missing.statusCode, 400, missing.body);
  assert.equal(missing.json().error.code, 'validation_failed');
  const remove = (id: number) => app.inject({ method: 'DELETE', url: `/api/media/${id}`, headers });
  storage.delete = async (key) => {
    assert.equal(key, '43.png');
    // The row still exists while the object is being deleted, but it can no longer be referenced.
    assert.ok(await mediaStore.findById(43));
    const duringRemoval = await create(43);
    assert.equal(duringRemoval.statusCode, 400, duringRemoval.body);
  };
  const removed = await remove(43);
  assert.equal(removed.statusCode, 204, removed.body);
  assert.equal(await mediaStore.findById(43), null);
  const created = await create(41);
  assert.equal(created.statusCode, 201, created.body);
  assert.equal((await remove(41)).statusCode, 409);
  const { id } = created.json();
  const unknown = { ...cards(404), version: 99 };
  const archived = { ...cards(41), type: 'retired/cards', version: 99 };
  const historical = { ...archived, props: { ...archived.props, imageMediaId: 44 } };
  await client`UPDATE builder_revisions SET document = ${client.json({ schemaVersion: 1, roots: [unknown, historical] })}
    WHERE document_id = ${id} AND revision = 1`;
  const save = (mediaId: number) => app.inject({
    method: 'PUT', url: `/api/builder/documents/${id}/draft`, headers,
    payload: { expectedRevision: 1, title: 'Draft', document: { schemaVersion: 1, roots: [section(mediaId), unknown] } },
  });
  const failed = await save(404);
  assert.equal(failed.statusCode, 400, failed.body);
  const saved = await save(42);
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().revision, 2);
  assert.deepEqual(saved.json().document.roots[1], unknown);
  assert.equal((await remove(42)).statusCode, 409);
  assert.deepEqual(checked, [[404], [43], [41], [404], [42]]);
  const detail = await app.inject({ url: '/api/media/41', headers });
  assert.deepEqual(detail.json().usage, [{ label: 'Draft (RU)', href: '/admin/builder/pages/' + id }]);
  // The target has been removed. Even the current title and link are now hidden.
  await client`UPDATE builder_documents SET kind = 'template' WHERE id = ${id}`;
  for (const mediaId of [41, 44]) {
    const result = await remove(mediaId);
    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.json().error.details.usage, [{ label: 'Используется в недоступном документе конструктора' }]);
  }
});
