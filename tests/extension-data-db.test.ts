import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import {
  parseDataPolicy, previewDataPurge, purgeData, registerDataPolicy, requireDataPolicy, runDataRetention,
} from '../packages/extension-runtime/src/retention.ts';
import { parseMediaPolicy, releaseMedia, retainMedia } from '../packages/kernel/src/media/retained.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };
const hash = 'a'.repeat(64);
const cms = 'module/cms';

async function installation(t: TestContext, name = 'cms') {
  const { url, client, connect } = await testSchema(t);
  const directory = `modules/${name}`;
  const manifest = JSON.parse(await readFile(`${directory}/extension.json`, 'utf8'));
  await runMigrations([...coreMigrations, ...manifest.migrations.map(({ id, path }: { id: string; path: string }) =>
    ({ id, path: `${directory}/${path}` }))], url);
  const db = connect();
  const policy = parseDataPolicy(JSON.parse(await readFile(`${directory}/data-policy.json`, 'utf8')));
  const key = `module/${name}`;
  await db.transaction(tx => registerDataPolicy(tx, key, hash, policy));
  const [{ id }] = await client`INSERT INTO extension_generations DEFAULT VALUES RETURNING id`;
  await client`INSERT INTO extension_active (generation_id) VALUES (${id})`;
  await client`
    INSERT INTO extension_versions (package_key, version, publisher, sha256, manifest)
    VALUES (${key}, '1.0.0', 'zveno', ${hash}, '{"dependencies": {}}')
  `;
  await client`
    INSERT INTO extension_packages (generation_id, package_key, version, position, source, enabled, grants)
    VALUES (${id}, ${key}, '1.0.0', 0, 'archive', false, '[]')
  `;
  const [admin] = await client`INSERT INTO users (email) VALUES ('owner@example.test') RETURNING id`;
  const [owner] = await client`
    UPDATE extension_site SET owner_id = ${admin.id}, owner_role = 'admin', actor_id = 'operator', epoch = gen_random_uuid()
    RETURNING epoch
  `;
  const approval = { ownerId: admin.id, expectedEpoch: owner.epoch, backupRef: 'b'.repeat(64) };
  const preview = () => db.transaction(tx => previewDataPurge(tx, key), { accessMode: 'read only' });
  const purge = (confirmation: string, override: Partial<typeof approval> = {}) =>
    db.transaction(tx => purgeData(tx, key, { ...approval, confirmation, ...override }));
  return { db, client, policy, key, id, preview, purge, approval };
}

test('ownership survives package removal and excludes a second claimant', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  await client`
    INSERT INTO extension_data_policies (package_key, sha256, policy)
    VALUES ('module/notes', ${hash}, '{}'), ('module/tasks', ${hash}, '{}')
  `;
  await client`INSERT INTO extension_data_tables (package_key, table_name) VALUES ('module/notes', 'notes')`;
  await assert.rejects(client`
    INSERT INTO extension_data_tables (package_key, table_name) VALUES ('module/tasks', 'notes')
  `, { code: '23505' });
  await assert.rejects(client`DELETE FROM extension_data_policies WHERE package_key = 'module/notes'`, { code: '23503' });
});

test('policies are strict, scoped to approved owner tables, and pinned to the release', postgresOnly, async t => {
  const { db, policy, client } = await installation(t);
  for (const table of ['users', '_zveno_migrations', 'settings', 'media', 'extension_active', 'public.entries', 'other;']) {
    assert.throws(() => parseDataPolicy({ ...policy, tables: [...policy.tables, table] }));
  }
  assert.throws(() => parseDataPolicy({ ...policy, sql: 'DELETE FROM users' }));
  assert.throws(() => parseDataPolicy({ ...policy, tables: ['entries'] }));
  assert.throws(() => parseDataPolicy({ ...policy, retention: [{ table: 'entries', column: 'id', rule: 'run' }] }));
  await assert.rejects(db.transaction(tx => registerDataPolicy(tx, 'module/tasks', hash, policy)));
  await assert.rejects(db.transaction(tx => registerDataPolicy(tx, cms, hash, { ...policy, retention: [] })));
  await assert.rejects(db.transaction(tx => requireDataPolicy(tx, cms, 'f'.repeat(64))));
  await db.transaction(tx => requireDataPolicy(tx, cms, hash));
  await client`ALTER TABLE form_submissions RENAME COLUMN created_at TO legacy`;
  await assert.rejects(db.transaction(tx => requireDataPolicy(tx, cms, hash)));
});

test('scheduled cleanup survives disable and file removal, retaining the 90-day boundary and live nonces', postgresOnly, async t => {
  const { db, client } = await installation(t);
  const now = new Date('2026-04-01T12:00:00Z');
  const cutoff = '2026-01-01T12:00:00.000Z';
  await client`
    INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash, created_at)
    SELECT 'contact', 'ru', 'Fixture', 'test@example.test', 'Example', repeat(i::text, 64),
           ${cutoff}::timestamptz + (i - 1) * interval '1 millisecond'
    FROM generate_series(0, 2) AS i
  `;
  await client`
    INSERT INTO form_submission_nonces (nonce_hash, expires_at)
    SELECT repeat(i::text, 64), ${now}::timestamptz + (i - 1) * interval '1 millisecond'
    FROM generate_series(0, 2) AS i
  `;
  const dryRun = await db.transaction(tx => runDataRetention(tx, { apply: false, now }), { accessMode: 'read only' });
  assert.deepEqual(dryRun, [
    { key: cms, table: 'form_submission_nonces', cutoff: now.toISOString(), matched: 2, deleted: 0, dryRun: true },
    { key: cms, table: 'form_submissions', cutoff, matched: 1, deleted: 0, dryRun: true },
  ]);
  await client`DELETE FROM extension_packages`;
  const apply = () => db.transaction(tx => runDataRetention(tx, { apply: true, now }));
  assert.deepEqual((await apply()).map(row => row.deleted), [2, 1]);
  assert.deepEqual((await apply()).map(row => row.deleted), [0, 0]);
  assert.deepEqual((await client`SELECT created_at FROM form_submissions ORDER BY created_at`)
    .map(row => row.created_at.toISOString()), [cutoff, '2026-01-01T12:00:00.001Z']);
  assert.deepEqual((await client`SELECT nonce_hash FROM form_submission_nonces`).map(row => row.nonce_hash), ['2'.repeat(64)]);
});

test('scheduled cleanup waits for the nonce before locking submissions during insertOnce', postgresOnly, async t => {
  const { db, client } = await installation(t);
  let cleanup!: Promise<unknown>;
  await client.begin(async writer => {
    // Pause insertOnce between claiming a nonce and inserting the inquiry.
    await writer`INSERT INTO form_submission_nonces (nonce_hash, expires_at)
      VALUES (${hash}, clock_timestamp() + interval '30 minutes')`;
    cleanup = db.transaction(tx => runDataRetention(tx, { apply: true })).then(() => null, error => error);
    const deadline = Date.now() + 5000;
    while (true) {
      const [waiting] = await writer`SELECT 1 FROM pg_catalog.pg_locks
        WHERE relation = 'form_submission_nonces'::regclass
          AND NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`;
      if (waiting) break;
      assert.ok(Date.now() < deadline, 'Expected cleanup to wait for the in-flight reservation');
      await delay(10);
    }
    await writer`INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash)
      VALUES ('contact', 'ru', 'Fixture', 'test@example.test', 'Example', ${hash})`;
  });
  assert.equal(await cleanup, null);
  assert.equal((await client`SELECT 1 FROM form_submissions`).length, 1);
});

test('an operator clock ahead of PostgreSQL cannot expire a live reservation', postgresOnly, async t => {
  const { db, client } = await installation(t);
  const [reservation] = await client`INSERT INTO form_submission_nonces (nonce_hash, submission_id, expires_at)
    VALUES (${hash}, 42, now() + interval '3 minutes')
    RETURNING expires_at, now() + interval '5 minutes' AS future`;
  for (const apply of [false, true]) {
    const report = await db.transaction(tx => runDataRetention(tx, { apply, now: reservation.future }));
    const nonce = report.find(row => row.table === 'form_submission_nonces')!;
    assert.equal(nonce.matched, 0);
    assert.equal(nonce.deleted, 0);
    assert.ok(new Date(nonce.cutoff) < reservation.expires_at);
  }
  assert.equal((await client`SELECT submission_id FROM form_submission_nonces`)[0].submission_id, 42);
});

test('scheduled cleanup cannot trigger a cascade, a custom trigger or a delete from an inherited table', postgresOnly, async t => {
  const { db, client } = await installation(t);
  const cleanup = () => db.transaction(tx => runDataRetention(tx, { apply: true }));
  await client`CREATE TABLE external_inbox (id integer REFERENCES form_submissions(id) ON DELETE CASCADE)`;
  await assert.rejects(cleanup(), /unsafe/i);
  await assert.rejects(db.transaction(tx => requireDataPolicy(tx, cms, hash)), /unsafe/i);
  await client`DROP TABLE external_inbox`;
  await client`CREATE TABLE external_inbox () INHERITS (form_submissions)`;
  await assert.rejects(cleanup(), /unsafe/i);
  await client`DROP TABLE external_inbox`;
  await client`CREATE FUNCTION unexpected() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$`;
  await client`CREATE TRIGGER unexpected AFTER DELETE ON form_submissions FOR EACH ROW EXECUTE FUNCTION unexpected()`;
  await assert.rejects(cleanup(), /unsafe/i);
});

test('purge needs a disabled package, no dependents, a current owner, backup and one-use confirmation', postgresOnly, async t => {
  const { client, id, preview, purge } = await installation(t);
  await client`UPDATE extension_packages SET enabled = true`;
  await assert.rejects(preview(), /enabled/i);
  await client`UPDATE extension_packages SET enabled = false`;
  await client`
    INSERT INTO extension_versions (package_key, version, publisher, sha256, manifest)
    VALUES ('plugin/list', '1.0.0', 'zveno', ${hash}, '{"dependencies": {"module/cms": "^1.0.0"}}')
  `;
  await client`
    INSERT INTO extension_packages (generation_id, package_key, version, position, source, enabled, grants)
    VALUES (${id}, 'plugin/list', '1.0.0', 1, 'archive', true, '[]')
  `;
  const blocked = await preview();
  assert.deepEqual(blocked.dependents, ['plugin/list']);
  await assert.rejects(purge(blocked.confirmation), /dependent/i);
  await client`UPDATE extension_packages SET enabled = false`;
  const { confirmation } = await preview();
  await assert.rejects(purge(confirmation, { ownerId: 99 }));
  await assert.rejects(purge(confirmation, { backupRef: '' }));
  await assert.rejects(purge('c'.repeat(64)), /confirmation/i);
  await purge(confirmation);
  await assert.rejects(purge(confirmation), /confirmation/i);
  const fresh = await preview();
  await client`UPDATE users SET role = 'editor'`;
  await client`UPDATE users SET role = 'admin'`;
  await assert.rejects(purge(fresh.confirmation), /owner/i);
});

test('after removal CMS purge preserves live nonces, other tables, IDs, schema and the journal', postgresOnly, async t => {
  const { client, preview, purge, db, policy } = await installation(t);
  const journal = () => client`SELECT * FROM _zveno_migrations ORDER BY id`;
  const before = await journal();
  await client`DELETE FROM extension_packages`;
  await client`INSERT INTO settings (key) VALUES ('theme.active')`;
  const insert = async () => (await client`
    INSERT INTO entries (type, locale, translation_group, slug, title)
    VALUES ('page', 'ru', gen_random_uuid(), 'start', 'Preview must not expose this') RETURNING id
  `)[0].id;
  const entry = await insert();
  const [revision] = await client`
    INSERT INTO revisions (entry_id, version, snapshot, action) VALUES (${entry}, 1, '{}', 'create') RETURNING id
  `;
  await client`UPDATE entries SET published_revision_id = ${revision.id}`;
  await client`INSERT INTO form_submission_nonces VALUES (${hash}, 42, now() + interval '30 minutes')`;
  await assert.rejects(purge((await preview()).confirmation), /expiry/i);
  await client`UPDATE form_submission_nonces SET expires_at = now()`;
  const report = await preview();
  assert.ok(!JSON.stringify(report).includes('Preview must not expose this'));
  assert.deepEqual(report.tables, policy.tables.map(name =>
    ({ name, count: ['entries', 'revisions', 'form_submission_nonces'].includes(name) ? 1 : 0 })));
  assert.deepEqual(await purge(report.confirmation), report);
  assert.ok((await preview()).tables.every(row => row.count === 0));
  assert.deepEqual(await journal(), before);
  assert.equal((await client`SELECT * FROM settings WHERE key = 'theme.active'`).length, 1);
  await db.transaction(tx => registerDataPolicy(tx, cms, hash, policy));
  assert.ok((await insert()) > entry);
});

test('purge rejects competing writes, changed rows with the same count, and external cascades', postgresOnly, async t => {
  const { db, client, key, preview, purge, approval } = await installation(t, 'site-users');
  await client`INSERT INTO site_users (email, password_hash, created_at) VALUES ('a@example.test', 'fake', now())`;
  const { confirmation } = await preview();
  await client.begin(async writer => {
    await writer`UPDATE site_users SET email = 'b@example.test'`;
    await assert.rejects(db.transaction(async tx => {
      await tx.execute(sql`SET LOCAL lock_timeout = '100ms'`);
      return purgeData(tx, key, { ...approval, confirmation });
    }), (error: unknown) => error instanceof Error && (error.cause as { code?: string })?.code === '55P03');
  });
  await assert.rejects(purge(confirmation), /confirmation/i);
  const fresh = await preview();
  await client`CREATE TABLE outsider (id integer REFERENCES site_users(id) ON DELETE CASCADE)`;
  await assert.rejects(purge(fresh.confirmation), /unsafe/i);
  assert.equal((await client`SELECT * FROM site_users`).length, 1);
  await client`DROP TABLE outsider`;
  await purge((await preview()).confirmation);
  assert.equal((await client`SELECT * FROM site_users`).length, 0);
});

test('purge supports Builder reciprocal keys and respects the media write barrier', postgresOnly, async t => {
  const { client, db, key, approval, preview, purge } = await installation(t, 'builder');
  const media = parseMediaPolicy(JSON.parse(await readFile('modules/builder/media-policy.json', 'utf8')));
  await client`INSERT INTO media (key, original_name, mime, size, width, height)
    VALUES ('image', 'image.png', 'image/png', 30, 2, 4)`;
  await client.begin(async tx => {
    const [doc] = await tx`INSERT INTO builder_documents (kind, key, locale) VALUES ('page', 'home', 'ru') RETURNING id`;
    await tx`INSERT INTO builder_revisions (document_id, revision, title, document)
      VALUES (${doc.id}, 1, 'Home', '{"mediaId":1}')`;
    await tx`UPDATE builder_documents SET published_revision = 1`;
  });
  await db.transaction(tx => retainMedia(tx, key, media));
  const { confirmation } = await preview();
  await assert.rejects(purge(confirmation), /unsafe/i);
  const releaseAndPurge = (token: string) => db.transaction(async tx => {
    await releaseMedia(tx, key);
    await purgeData(tx, key, { ...approval, confirmation: token });
  });
  await assert.rejects(releaseAndPurge('d'.repeat(64)), /confirmation/i);
  await assert.rejects(client`UPDATE media SET deleting = true`, { code: '23503' });
  await assert.rejects(client`UPDATE builder_revisions SET document = '{}'`, /retained extension content/);
  await releaseAndPurge(confirmation);
  await client`UPDATE media SET deleting = true`;
  assert.ok((await preview()).tables.every(row => row.count === 0));
});

test('a stale transaction snapshot cannot purge before observing a committed writer', postgresOnly, async t => {
  const { db, client, key, preview, approval } = await installation(t, 'site-users');
  const { confirmation } = await preview();
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql`SELECT 1`);
    await client`INSERT INTO site_users (email, password_hash, created_at) VALUES ('new@example.test', 'fake', now())`;
    await purgeData(tx, key, { ...approval, confirmation });
  }, { isolationLevel: 'repeatable read' }), /READ COMMITTED/);
  assert.equal((await client`SELECT * FROM site_users`).length, 1);
});

test('a removed owner needs a known release and a complete table mapping', postgresOnly, async t => {
  const { client, preview } = await installation(t);
  await client`DELETE FROM extension_packages`;
  await client`UPDATE extension_versions SET sha256 = ${'c'.repeat(64)}`;
  await assert.rejects(preview(), /release/i);
  await client`UPDATE extension_versions SET sha256 = ${hash}`;
  await client`DELETE FROM extension_data_tables WHERE table_name = 'entries'`;
  await assert.rejects(preview(), /ownership/i);
});
