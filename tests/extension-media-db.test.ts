import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import type { Database } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { loadRelease, type LoadedRelease } from '@zveno/extension-runtime';
import { parseDataPolicy, registerDataPolicy, runDataRetention } from '../packages/extension-runtime/src/retention.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { csrfTokenFor, hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { parseMediaPolicy, releaseMedia, retainMedia } from '../packages/kernel/src/media/retained.ts';
import { PostgresMediaStore } from '../packages/kernel/src/media/store-postgres.ts';
import { testSchema } from './helpers/database.ts';
import { buildFixture } from './helpers/extension-build.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };
const empty = { name: 'Empty', modules: [], locales: ['ru'], defaultLocale: 'ru', coreMigrations };

async function fixture(t: TestContext) {
  const { client, connect, url } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  await client`
    INSERT INTO media (key, original_name, mime, size, width, height)
    SELECT 'original-' || n, 'original.png', 'image/png', 30, 2, 4
    FROM generate_series(1, 10) n`;
  async function install(name: 'cms' | 'builder' | 'site-users', sha256 = 'a'.repeat(64)) {
    const root = new URL('../modules/' + name + '/', import.meta.url);
    const read = async (file: string) => JSON.parse(await readFile(new URL(file, root), 'utf8'));
    const { migrations } = await read('extension.json') as { migrations: { id: string; path: string }[] };
    await runMigrations(migrations.map(({ id, path }) => ({ id, path: fileURLToPath(new URL(path, root)) })), url);
    const data = parseDataPolicy(await read('data-policy.json'));
    await db.transaction(tx => registerDataPolicy(tx, data.key, sha256, data));
    return parseMediaPolicy(await read('media-policy.json'));
  }
  async function cmsContent() {
    const policy = await install('cms');
    await client`
      INSERT INTO entries (type, locale, translation_group, slug, title, data, blocks, seo)
      VALUES ('old-type', 'fr', gen_random_uuid(), 'private', 'Private title',
        '{"imageMediaId":1}', '[{"type":"retired","version":55,"props":{"items":[{"x":{"mediaId":2}}]}}]',
        '{"imageMediaId":3}')`;
    await client`
      INSERT INTO revisions (entry_id, version, snapshot, action) VALUES
        (1, 1, '{"blocks":[{"props":{"mediaId":4}}],"data":{"imageMediaId":1}}', 'create'),
        (1, 2, '{"seo":{"imageMediaId":5}}', 'publish')`;
    return policy;
  }
  const refs = async () => (await client`SELECT media_id FROM extension_retained_media ORDER BY media_id`).map(row => row.media_id);
  return { client, db, install, cmsContent, refs };
}

test('a retained reference excludes removal reservations as well as deletion', postgresOnly, async t => {
  const { client } = await fixture(t);
  await client`INSERT INTO extension_retained_media (package_key, media_id) VALUES ('module/example', 1)`;
  await assert.rejects(client`UPDATE media SET deleting = true WHERE id = 1`, { code: '23503' });
  await assert.rejects(client`DELETE FROM media WHERE id = 1`, { code: '23503' });
  await client`UPDATE media SET deleting = true WHERE id = 2`;
  await assert.rejects(client`INSERT INTO extension_retained_media (package_key, media_id) VALUES ('module/example', 2)`,
    { code: '23503' });
});

async function mediaHttp(t: TestContext, db: Database, release?: LoadedRelease) {
  const authStore = new MemoryAuthStore();
  authStore.users.push({ id: 1, email: 'editor@example.test', passwordHash: null, role: 'editor' });
  await authStore.createSession({
    tokenHash: hashSessionToken('editor'), createdAt: new Date(), expiresAt: new Date(Date.now() + 3600000),
  }, authStore.users[0]);
  const deleted: string[] = [];
  const { app } = await createApp(release?.site ?? empty, {
    adminDir: null, logger: false, authStore, database: { db, async close() {} },
    runtime: release?.runtime,
    public: release ? { assetBase: '', render: () => ({ head: '', body: '' }) } : undefined,
    storage: {
      async put() { throw new Error('Unexpected upload'); },
      async get() { throw new Error('Unexpected read'); },
      async delete(key) { deleted.push(key); },
      publicUrl: key => '/' + key,
    },
  });
  t.after(() => app.close());
  const headers = {
    origin: 'http://127.0.0.1:3000', cookie: 'zveno_session=editor', 'x-csrf-token': csrfTokenFor('editor'),
    ...(release ? { 'x-zveno-generation': release.runtime.generation } : {}),
  };
  const remove = (id: number) => app.inject({ method: 'DELETE', url: '/api/media/' + id, headers });
  return { app, headers, remove, deleted };
}

test('an Empty process reports retained usage without content labels and refuses storage I/O', postgresOnly, async t => {
  const { db, client, cmsContent } = await fixture(t);
  const cms = await cmsContent();
  await db.transaction(tx => retainMedia(tx, 'module/cms', cms));
  // The installed version no longer declares this logo. Only the inactive
  // pinned version can use the saved field.
  await client`INSERT INTO themes (name, version, manifest) VALUES ('old', '2.0.0',
    '{"name":"old","version":"2.0.0","label":"Old","description":"Example","templates":["page"],"blocks":[],"settings":{}}')`;
  await client`INSERT INTO settings (key, locale, value) VALUES
    ('theme.active', '', '"other"'),
    ('theme.settings.old', '', '{"$pinned":["brand"],"brand":{"kind":"media","id":9}}')`;
  const { app, headers, remove, deleted } = await mediaHttp(t, db);
  const usage = [{ label: 'Используется в сохранённых данных расширения' }];
  const detail = await app.inject({ url: '/api/media/1', headers });
  assert.equal(detail.statusCode, 200);
  assert.deepEqual(detail.json().usage, usage);
  for (const id of [1, 2, 3, 4, 5]) {
    const conflict = await remove(id);
    assert.equal(conflict.statusCode, 409);
    assert.deepEqual(conflict.json().error.details.usage, usage);
  }
  assert.equal((await remove(9)).statusCode, 409);
  assert.deepEqual(deleted, []);
  assert.equal((await remove(10)).statusCode, 204);
  assert.deepEqual(deleted, ['original-10']);
});

test('a signed Builder upgrade protects historical images after reactivation', postgresOnly, async t => {
  const { root, publish } = await buildFixture(t);
  const builder = await publish('modules/builder');
  // 1.0.0 only checked the draft and published revision. The registry cannot
  // replace a previously accepted archive with different bytes at that version.
  assert.notEqual(builder.manifest.version, '1.0.0');
  const theme = await publish('packages/theme-plain');
  const { db, client, install, refs } = await fixture(t);
  const policy = await install('builder', builder.sha256);
  await client.begin(async tx => {
    await tx`INSERT INTO builder_documents (kind, key, locale, revision) VALUES ('page', 'old', 'ru', 2)`;
    await tx`INSERT INTO builder_revisions (document_id, revision, title, document) VALUES
      (1, 1, 'Archived', '{"roots":[{"type":"retired/cards","version":8,"props":{"mediaId":6}}]}'),
      (1, 2, 'Draft', '{"roots":[]}')`;
  });
  await db.transaction(tx => retainMedia(tx, 'module/builder', policy));
  assert.deepEqual(await refs(), [6]);
  await db.transaction(tx => releaseMedia(tx, 'module/builder'));
  assert.deepEqual(await refs(), []);
  const release = await loadRelease(empty, { generation: randomUUID(), packages: [builder, theme] }, root);
  const { remove, deleted } = await mediaHttp(t, db, release);
  const result = await remove(6);
  assert.equal(result.statusCode, 409);
  assert.deepEqual(result.json().error.details.usage, [{ label: 'Draft (RU)', href: '/admin/builder/pages/1' }]);
  assert.deepEqual(deleted, []);
});

test('all historical and current documents survive removal independently for each owner', postgresOnly, async t => {
  const { db, client, install, cmsContent, refs } = await fixture(t);
  const cms = await cmsContent();
  const builder = await install('builder');
  const users = await install('site-users');
  await client.begin(async tx => {
    await tx`INSERT INTO builder_documents (kind, key, locale, revision) VALUES ('page', 'old', 'ru', 3)`;
    await tx`INSERT INTO builder_revisions (document_id, revision, title, document) VALUES
      (1, 1, 'Archived', '{"nodes":[{"props":{"mediaId":6}}]}'),
      (1, 2, 'Published', '{"nodes":[{"props":{"mediaId":7}}]}'),
      (1, 3, 'Draft', '{"nodes":[{"props":{"mediaId":8}},{"props":{"mediaId":4}}]}')`;
    await tx`UPDATE builder_documents SET published_revision = 2 WHERE id = 1`;
  });
  await db.transaction(async tx => {
    await retainMedia(tx, 'module/cms', cms);
    await retainMedia(tx, 'module/builder', builder);
    await retainMedia(tx, 'module/site-users', users);
  });
  assert.deepEqual(await refs(), [1, 2, 3, 4, 4, 5, 6, 7, 8]);
  await assert.rejects(client`UPDATE entries SET data = '{"mediaId":9}'`, /retained extension content/);
  await assert.rejects(client`DELETE FROM revisions`, /retained extension content/);
  await assert.rejects(client`INSERT INTO builder_revisions (document_id, revision, title, document)
    VALUES (1, 4, 'New', '{"mediaId":9}')`, /retained extension content/);
  await client`INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash, created_at)
    VALUES ('contact', 'ru', 'Old', 'test@example.test', 'Expired', repeat('a', 64), now() - interval '100 days')`;
  await client`INSERT INTO form_submission_nonces (nonce_hash, expires_at) VALUES (repeat('a', 64), now() - interval '1 day')`;
  const retention = await db.transaction(tx => runDataRetention(tx, { apply: true }));
  assert.deepEqual(retention.map(row => row.deleted), [1, 1]);
  await assert.rejects(db.transaction(async tx => {
    await releaseMedia(tx, 'module/cms');
    await tx.execute(sql`DELETE FROM entries`);
    throw new Error('purge failed');
  }), /purge failed/);
  await assert.rejects(client`UPDATE entries SET data = '{}'`, /retained extension content/);
  assert.deepEqual(await refs(), [1, 2, 3, 4, 4, 5, 6, 7, 8]);
  await db.transaction(tx => releaseMedia(tx, 'module/cms'));
  await client`UPDATE entries SET data = '{}'`;
  assert.deepEqual(await refs(), [4, 6, 7, 8]);
  await db.transaction(tx => releaseMedia(tx, 'module/builder'));
  assert.deepEqual(await refs(), []);
});

test('incomplete coverage, unowned sources and invalid references abort disabling', postgresOnly, async t => {
  const { db, client, cmsContent, refs } = await fixture(t);
  const cms = await cmsContent();
  const disable = (policy = cms) => db.transaction(tx => retainMedia(tx, 'module/cms', policy));
  await assert.rejects(db.transaction(tx => retainMedia(tx, 'module/cms', cms),
    { isolationLevel: 'repeatable read' }), /READ COMMITTED/);
  assert.throws(() => parseMediaPolicy({ ...cms, sql: 'SELECT 1' }));
  assert.throws(() => parseMediaPolicy({ ...cms, sources: [...cms.sources, ...cms.sources] }));
  await assert.rejects(disable({ ...cms, packageKey: 'module/other' }));
  await assert.rejects(disable({ ...cms, sources: [] }));
  await assert.rejects(disable({ ...cms, sources: cms.sources.filter(source => source.table !== 'revisions') }));
  await assert.rejects(disable({ ...cms, sources: [...cms.sources, { table: 'settings', columns: ['value'] }] }));
  await assert.rejects(disable({ ...cms, sources: [{ table: 'entries;--', columns: ['data'] }] }));
  await client`ALTER TABLE entries ADD COLUMN attachments jsonb`;
  await assert.rejects(disable());
  await client`ALTER TABLE entries DROP COLUMN attachments`;
  await client`UPDATE revisions SET snapshot = '{"mediaId":"unexpected"}' WHERE version = 1`;
  await assert.rejects(disable());
  await client`UPDATE revisions SET snapshot = '{"mediaId":9999}' WHERE version = 1`;
  await assert.rejects(disable());
  await client`UPDATE revisions SET snapshot = '{"mediaId":5}' WHERE version = 1`;
  await client`UPDATE media SET deleting = true WHERE id = 5`;
  await assert.rejects(disable());
  assert.deepEqual(await refs(), []);
  await client`UPDATE entries SET data = '{}'`;
});

test('domains and composite columns cannot hide media from a snapshot', postgresOnly, async t => {
  const { db, client, cmsContent, refs } = await fixture(t);
  const cms = await cmsContent();
  const disable = () => db.transaction(tx => retainMedia(tx, 'module/cms', cms));
  await client`INSERT INTO terms (taxonomy, locale, translation_group, slug, name)
    VALUES ('tag', 'ru', gen_random_uuid(), 'term', 'Term')`;
  await client`CREATE DOMAIN media_blob AS jsonb`;
  await client`ALTER TABLE terms ADD COLUMN icon media_blob DEFAULT '{"mediaId":9}'`;
  await assert.rejects(disable(), /coverage for terms/);
  await client`ALTER TABLE terms DROP COLUMN icon`;
  await client`CREATE TYPE media_item AS (icon jsonb)`;
  await client`ALTER TABLE terms ADD COLUMN item media_item DEFAULT ROW('{"mediaId":9}')::media_item`;
  await assert.rejects(disable(), /coverage for terms/);
  assert.deepEqual(await refs(), []);
});

test('unsupported references and a conflict with scheduled cleanup block the snapshot', postgresOnly, async t => {
  const { db, client, cmsContent } = await fixture(t);
  const cms = await cmsContent();
  await client`ALTER TABLE terms ADD COLUMN icon integer REFERENCES media(id)`;
  await assert.rejects(db.transaction(tx => retainMedia(tx, 'module/cms', cms)), /coverage/);
  await client`ALTER TABLE terms DROP COLUMN icon`;
  await client`ALTER TABLE form_submissions ADD COLUMN attachments jsonb`;
  await assert.rejects(db.transaction(tx => retainMedia(tx, 'module/cms', {
    ...cms, sources: [...cms.sources, { table: 'form_submissions', columns: ['attachments'] }],
  })), /coverage/);
});

async function waitForBlockedPeer(tx: Pick<Database, 'execute'>) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const rows = await tx.execute(sql`
      SELECT 1 FROM pg_catalog.pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
    `);
    if (rows.length) return;
    await delay(10);
  }
  assert.fail('Expected a conflicting lock on the other connection');
}

test('a snapshot sees the last concurrent write and blocks stale writers until rollback or commit', postgresOnly, async t => {
  const { db, client, cmsContent, refs } = await fixture(t);
  const cms = await cmsContent();
  let disabled!: Promise<void>;
  await db.transaction(async writer => {
    await writer.execute(sql`UPDATE entries SET data = '{"imageMediaId":9}'`);
    disabled = db.transaction(tx => retainMedia(tx, 'module/cms', cms));
    await waitForBlockedPeer(writer);
  });
  await disabled;
  assert.deepEqual(await refs(), [1, 2, 3, 4, 5, 9]);
  await db.transaction(tx => releaseMedia(tx, 'module/cms'));
  let stale!: Promise<void>;
  await db.transaction(async tx => {
    await retainMedia(tx, 'module/cms', cms);
    stale = assert.rejects(client`UPDATE entries SET data = '{"mediaId":10}'`, /retained extension content/);
    await waitForBlockedPeer(tx);
  });
  await stale;
  assert.deepEqual(await refs(), [1, 2, 3, 4, 5, 9]);
});

test('a concurrent removal reservation and a snapshot cannot both commit', postgresOnly, async t => {
  const { db, cmsContent, refs } = await fixture(t);
  const cms = await cmsContent();
  const media = new PostgresMediaStore(db);
  let conflict!: Promise<void>;
  await db.transaction(async tx => {
    await retainMedia(tx, 'module/cms', cms);
    conflict = assert.rejects(media.reserveRemoval(4, async scope => {
      if (await media.isRetained(4, scope)) throw new Error('in use');
    }), /in use/);
    await waitForBlockedPeer(tx);
  });
  await conflict;
  await db.transaction(tx => releaseMedia(tx, 'module/cms'));
  await db.transaction(async tx => {
    await tx.execute(sql`UPDATE media SET deleting = true WHERE id = 4`);
    conflict = assert.rejects(db.transaction(other => retainMedia(other, 'module/cms', cms)),
      (error: Error) => (error.cause as { code?: string })?.code === '23503');
    await waitForBlockedPeer(tx);
  });
  await conflict;
  assert.deepEqual(await refs(), []);
});
