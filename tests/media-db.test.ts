import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { settings, users } from '../packages/db/src/index.ts';
import { createUser } from '../packages/db/src/users.ts';
import { PostgresMediaStore } from '../packages/kernel/src/media/store-postgres.ts';
import { rekeyMedia } from '../packages/kernel/src/media/rekey.ts';
import type { NewMedia } from '../packages/kernel/src/media/store.ts';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { testDatabase, testSchema } from './helpers/database.ts';
import { PostgresThemeStore } from '../packages/kernel/src/themes/store-postgres.ts';
import { ThemeHost } from '../packages/kernel/src/themes/host.ts';
import { readObjectInventory } from '../scripts/lib/site-transfer/inventory.ts';

test('theme media usage reads inactive pins inside the deletion transaction and ignores localized settings', {
  skip: process.env.TEST_MEDIA_DB !== '1',
}, async t => {
  const db = await testDatabase(t);
  const store = new PostgresThemeStore(db);
  const host = new ThemeHost({ root: tmpdir(), store, requiredTemplates: [], log: { error() {} } });
  const record = await new PostgresMediaStore(db).insert({
    key: 'media/logo.png', originalName: 'logo.png', mime: 'image/png', size: 10,
    width: 4, height: 3, alt: {}, variants: [], uploadedBy: null,
  });
  const value = {
    $pinned: ['brand'], brand: { kind: 'media', id: record.id },
    badge: { kind: 'svg', key: 'theme-logos/custom/badge.svg', width: 4, height: 3 },
  };
  await db.insert(settings).values({ key: 'theme.settings.localized', locale: 'ru', value });
  await db.transaction(async tx => {
    await store.forTransaction(tx).setSetting('theme.settings.custom', value);
    assert.deepEqual(await host.mediaUsage(record.id, tx), [{ label: 'Логотип темы custom' }]);
  });
  assert.deepEqual([...(await readObjectInventory(db))].map(item => item.key), [record.key, value.badge.key]);
  await store.deleteSetting('theme.settings.custom');
  assert.deepEqual(await host.mediaUsage(record.id), []);
});

test('a pending removal blocks new theme logos, rekey and export until retry', {
  skip: process.env.TEST_MEDIA_DB !== '1',
}, async (t) => {
  const { url, client, connect } = await testSchema(t);
  const upgrade = coreMigrations.findIndex(({ id }) => id === 'core-0005-media-deletion');
  assert.ok(upgrade > 0);
  await runMigrations(coreMigrations.slice(0, upgrade), url);
  const [legacy] = await client`
    INSERT INTO media (key, original_name, mime, size, width, height, variants)
    VALUES ('logo.png', 'logo.png', 'image/png', 10, 4, 3,
      '[{"key":"media/logo.webp","format":"webp","size":5,"width":4,"height":3}]')
    RETURNING id`;
  await runMigrations(coreMigrations, url);
  const db = connect();
  const store = new PostgresMediaStore(db);
  const id = Number(legacy.id);
  assert.equal((await store.findMany([id])).length, 1);
  assert.equal((await store.findByKeyPrefix('media/')).length, 1);
  const themes = new PostgresThemeStore(db);
  const logo = { logo: { kind: 'media', id } };
  await store.reserveRemoval(id, async () => {});
  await assert.rejects(themes.setSetting('theme.settings.default', logo, [id]), { status: 400 });
  assert.equal(await themes.getSetting('theme.settings.default'), null);
  assert.deepEqual(await store.findByKeyPrefix('media/'), []);
  assert.deepEqual(await store.findMany([id]), []);
  await assert.rejects(readObjectInventory(db), /Retry removal/);
});

test('Postgres media store: CRUD, search, ON DELETE SET NULL', {
  skip: process.env.TEST_MEDIA_DB !== '1',
}, async (t) => {
  const db = await testDatabase(t);
  const store = new PostgresMediaStore(db);
  const prefix = `media-test-${Date.now()}`;
  const email = `${prefix}@zveno.local`;
  const make = (name: string, extra: Partial<NewMedia> = {}): NewMedia => ({
    key: `${prefix}/${name}`,
    originalName: `${prefix}-${name}`,
    mime: 'image/png',
    size: 10,
    width: 4,
    height: 3,
    alt: {},
    variants: [{ format: 'webp', width: 4, height: 3, key: `${prefix}/${name}.webp`, size: 5 }],
    uploadedBy: null,
    ...extra,
  });
  const base = Date.now();
  const a = await store.insert(make('Cat.png', { createdAt: new Date(base) }));
  const b = await store.insert(make('100%_done.png', { createdAt: new Date(base + 1000) }));
  const c = await store.insert(make('dog.png', { createdAt: new Date(base + 2000) }));
  assert.ok(a.id > 0 && a.createdAt instanceof Date);
  assert.deepEqual(a.variants[0]?.format, 'webp');
  assert.deepEqual((await store.findMany([c.id, a.id, 2_000_000_000])).map((m) => m.id).sort(), [a.id, c.id].sort());
  assert.deepEqual(await store.findMany([]), []);
  assert.equal(await store.findById(2_000_000_000), null);

  const listed = await store.list({ q: prefix, page: 1, perPage: 10 });
  assert.deepEqual(listed.items.map((m) => m.id), [c.id, b.id, a.id]);
  assert.equal(listed.total, 3);
  assert.deepEqual((await store.list({ q: `${prefix}-CAT`, page: 1, perPage: 10 })).items.map((m) => m.id), [a.id]);
  assert.equal((await store.list({ q: `${prefix}-100%`, page: 1, perPage: 10 })).total, 1);
  assert.equal((await store.list({ q: `${prefix}-%`, page: 1, perPage: 10 })).total, 0);
  assert.equal((await store.list({ q: `${prefix}-100_`, page: 1, perPage: 10 })).total, 0);
  assert.equal((await store.list({ q: `${prefix}-100\\`, page: 1, perPage: 10 })).total, 0);
  const page2 = await store.list({ q: prefix, page: 2, perPage: 2 });
  assert.deepEqual(page2.items.map((m) => m.id), [a.id]);
  assert.equal(page2.total, 3);

  const updated = await store.updateAlt(a.id, { ru: 'кот' });
  assert.deepEqual(updated!.alt, { ru: 'кот' });
  assert.deepEqual((await store.updateAlt(a.id, { en: 'cat' }))!.alt, { en: 'cat' });
  assert.equal(await store.updateAlt(2_000_000_000, {}), null);

  await store.remove(c.id);
  assert.equal(await store.findById(c.id), null);

  const user = await createUser(db, { email, role: 'author', passwordHash: null });
  const owned = await store.insert(make('owned.png', { uploadedBy: user.id }));
  assert.equal(owned.uploadedBy, user.id);
  await db.delete(users).where(eq(users.id, user.id));
  assert.equal((await store.findById(owned.id))!.uploadedBy, null);
});

test('Postgres media store: findByKeyPrefix and replaceKeys for the media/ rekey', {
  skip: process.env.TEST_MEDIA_DB !== '1',
}, async (t) => {
  const db = await testDatabase(t);
  const store = new PostgresMediaStore(db);
  const prefix = `media-rekey-${Date.now()}`;
  const base = {
    originalName: `${prefix}.png`,
    mime: 'image/png',
    size: 1,
    width: 1,
    height: 1,
    alt: {},
    uploadedBy: null,
  };
  const variant = (key: string) => ({ format: 'webp' as const, width: 1, height: 1, key, size: 1 });
  const onlyKey = await store.insert({ ...base, key: `media/${prefix}/a.png`, variants: [variant(`${prefix}/a.webp`)] });
  const onlyVariant = await store.insert({ ...base, key: `${prefix}/b.png`, variants: [variant(`media/${prefix}/b.webp`)] });
  const clean = await store.insert({ ...base, key: `${prefix}/c.png`, variants: [variant(`${prefix}/c.webp`)] });
  const found = (await store.findByKeyPrefix('media/')).map((row) => row.id);
  assert.ok(found.includes(onlyKey.id) && found.includes(onlyVariant.id));
  assert.ok(!found.includes(clean.id));

  const root = await mkdtemp(join(tmpdir(), 'zveno-rekey-db-'));
  try {
    const storage = new DiskStorage(root);
    for (const record of [onlyKey, onlyVariant]) {
      for (const key of [record.key, ...record.variants.map((item) => item.key)]) {
        if (key.startsWith('media/')) await storage.put(key, Readable.from(Buffer.from(key)), { contentType: 'x/y' });
      }
    }
    // Недостающие файлы (ключи без префикса) тоже создаём: они уже «на месте».
    await storage.put(`${prefix}/a.webp`, Readable.from(Buffer.from('a')), { contentType: 'image/webp' });
    await storage.put(`${prefix}/b.png`, Readable.from(Buffer.from('b')), { contentType: 'image/png' });
    const result = await rekeyMedia({ store, storage });
    assert.equal(result.rows, 2);
    assert.deepEqual(result.failed, []);
    assert.equal(await readFile(join(root, prefix, 'a.png'), 'utf8'), `media/${prefix}/a.png`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  assert.equal((await store.findById(onlyKey.id))!.key, `${prefix}/a.png`);
  assert.deepEqual((await store.findById(onlyVariant.id))!.variants.map((item) => item.key), [`${prefix}/b.webp`]);
  const after = (await store.findByKeyPrefix('media/')).map((row) => row.id);
  assert.ok(!after.includes(onlyKey.id) && !after.includes(onlyVariant.id));
});
