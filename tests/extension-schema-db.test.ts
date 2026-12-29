import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

test('the deployment hook runs under the migration lock before the journal exists', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  let protectedBefore = false;
  await runMigrations([], url, {
    backfills: [],
    async before(db) {
      const [lock] = await client`
        SELECT pg_try_advisory_xact_lock(hashtextextended('zveno:migrations:' || current_schema(), 0)) AS available
      `;
      assert.equal(lock.available, false);
      await db.transaction(async tx => {
        const [row] = await tx.execute(sql`SELECT to_regclass('_zveno_migrations') AS journal`);
        assert.equal(row.journal, null);
      });
      protectedBefore = true;
    },
  });
  assert.ok(protectedBefore);
});

test('registry upgrade preserves the previous journal and binds package versions and order to one generation', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations(coreMigrations.filter(({ id }) => id < 'core-0007'), url);
  const journal = () => client`SELECT id, applied_at FROM _zveno_migrations WHERE id < 'core-0007' ORDER BY id`;
  const original = await journal();
  await runMigrations(coreMigrations, url);
  await runMigrations(coreMigrations, url);
  assert.deepEqual(await journal(), original);

  await client`INSERT INTO extension_publishers (package_key, publisher) VALUES ('module/cms', 'zveno')`;
  const add = (key: string, version: string, hash: string) => client`
    INSERT INTO extension_versions (package_key, version, publisher, sha256, manifest)
    VALUES (${key}, ${version}, 'zveno', ${hash}, '{}')
  `;
  await add('module/cms', '1.0.0', 'a'.repeat(64));
  await add('module/cms', '2.0.0', 'b'.repeat(64));
  await add('plugin/cms', '1.0.0', 'c'.repeat(64));
  await assert.rejects(add('module/cms', '1.0.0', 'd'.repeat(64)), { code: '23505' });
  await assert.rejects(add('cms', '3.0.0', 'e'.repeat(64)), { code: '23514' });
  await assert.rejects(add('module/cms', '3.0.0', 'bogus'), { code: '23514' });
  const id = randomUUID();
  await client`INSERT INTO extension_generations (id) VALUES (${id})`;
  const attach = (key: string, version: string, position: number) => client`
    INSERT INTO extension_packages (generation_id, package_key, version, position, source, enabled, grants)
    VALUES (${id}, ${key}, ${version}, ${position}, 'archive', false, '["content.read"]')
  `;
  await attach('module/cms', '1.0.0', 0);
  await assert.rejects(attach('module/cms', '2.0.0', 1), { code: '23505' });
  await assert.rejects(attach('plugin/cms', '1.0.0', 0), { code: '23505' });
  await assert.rejects(attach('plugin/cms', '2.0.0', 1), { code: '23503' });
  await assert.rejects(attach('plugin/cms', '1.0.0', -1), { code: '23514' });
  await client`INSERT INTO extension_active (generation_id) VALUES (${id})`;
  await assert.rejects(client`INSERT INTO extension_active VALUES (false, ${id})`, { code: '23514' });
  await assert.rejects(client`UPDATE extension_active SET generation_id = ${randomUUID()}`, { code: '23503' });
  await assert.rejects(client`DELETE FROM extension_versions WHERE version = '1.0.0'`, { code: '23503' });
});

test('an extension request cannot claim approval or create an operation', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const submit = (action: string) => client`
    INSERT INTO extension_requests (plan_id, actor_id, package_key, version, action)
    VALUES (${randomUUID()}, 'web', 'module/cms', '1.0.0', ${action}) RETURNING id
  `;
  await assert.rejects(submit('approve'), { code: '23514' });
  assert.ok((await submit('install'))[0].id);
  assert.equal((await client`SELECT id FROM extension_operations`).length, 0);
  assert.equal((await client`SELECT generation_id FROM extension_active`).length, 0);
});
