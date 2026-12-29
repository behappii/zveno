import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import {
  createReleaseRegistry, pendingReleaseMigrations, recordReleaseMigrations, stageReleasePackage,
} from '@zveno/extension-runtime';
import { testSchema } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

test('acceptance rechecks physical files after waiting for a competing retirement', postgresOnly, async t => {
  const { url, client, connect } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const temp = await mkdtemp(join(tmpdir(), 'zveno-retire-race-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'extensions');
  const registry = createReleaseRegistry(connect(), root);
  const { build, trust } = testPublisher();
  const staged = await stageReleasePackage(root, build({ name: 'notes', version: '1.0.0' }), trust);
  const pkg = { ...staged, source: 'offline', enabled: false, grants: [] };
  let result!: Promise<string>;
  await client.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('zveno:extensions:' || current_schema(), 0))`;
    result = registry.acceptRelease([pkg], { expectedGeneration: null, actorId: 'owner' });
    result.catch(() => {});
    const deadline = Date.now() + 5000;
    for (;;) {
      const [blocked] = await tx`SELECT 1 FROM pg_locks a JOIN pg_locks b USING (locktype, database, classid, objid, objsubid)
        WHERE a.pid = pg_backend_pid() AND a.locktype = 'advisory' AND NOT b.granted`;
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'the second operator must wait on the release lock');
      await delay(10);
    }
    await rename(staged.directory, join(temp, 'retired'));
  });
  await assert.rejects(result, /SHA-256|ENOENT/);
  assert.equal((await registry.readActiveRelease()).generation, null);
});

test('adoption pins legacy SQL once and names new steps by owner, even after removal', postgresOnly, async t => {
  const { url, client, connect } = await testSchema(t);
  const root = await mkdtemp(join(tmpdir(), 'zveno-adopt-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const db = connect();
  const registry = createReleaseRegistry(db, root);
  const { build, trust } = testPublisher();
  const old = 'CREATE TABLE notes (id serial PRIMARY KEY, title text);';
  const next = 'ALTER TABLE notes ADD COLUMN locale text;';
  const steps = [{ id: 'notes-0000-init', path: 'migrations/0000_init.sql' },
    { id: 'notes-0001-locale', path: 'migrations/0001_locale.sql' }];
  async function release(version: string, sql: string[]) {
    const pkg = await stageReleasePackage(root, build({
      name: 'notes', version, capabilities: ['database'], migrations: steps.slice(0, sql.length),
    }, {
      'server/index.js': 'throw Error("do not import adoption candidates")',
      ...Object.fromEntries(sql.map((s, i) => [steps[i].path, s])),
    }), trust);
    return { ...pkg, grants: ['database'], source: 'offline', enabled: true };
  }
  const path = join(root, 'original.sql');
  await writeFile(path, old);
  await runMigrations([...coreMigrations, { id: steps[0].id, path }], url);
  await client`INSERT INTO notes(title) VALUES ('keep')`;
  const journal = () => client`SELECT id, applied_at FROM _zveno_migrations ORDER BY id`;
  // This is a different, valid legacy module name. Matching by a guessed
  // prefix (notes-NNNN) would make its history belong to notes as well.
  await client`INSERT INTO _zveno_migrations (id) VALUES ('notes-2026-0000-init')`;
  const before = await journal();
  const a = await release('1.0.0', [old]);
  // Renaming old steps without an explicit mapping would run CREATE TABLE twice.
  await assert.rejects(pendingReleaseMigrations(db, a), /unmapped/i);
  const accept = (legacy: boolean, fail = false) => registry.acceptRelease([a], {
    actorId: 'operator', expectedGeneration: null,
  }, async tx => {
    await recordReleaseMigrations(tx, a, legacy ? 'legacy' : 'managed');
    if (fail) throw new Error('incomplete adoption');
  });
  await assert.rejects(accept(false), /unmapped/i);
  await assert.rejects(accept(true, true), /incomplete adoption/);
  assert.equal((await registry.readActiveRelease()).generation, null);
  assert.equal((await client`SELECT 1 FROM extension_migrations`).length, 0);
  const first = await accept(true);
  assert.deepEqual(await pendingReleaseMigrations(db, a), []);
  assert.deepEqual(await journal(), before);
  const [record] = await client`SELECT * FROM extension_migrations`;
  assert.equal(record.package_key, 'module/notes');
  assert.equal(record.journal_id, steps[0].id);
  assert.equal(record.sha256, a.manifest.files.find(f => f.path === steps[0].path)!.sha256);
  const b = await release('1.1.0', [old, next]);
  const pending = await pendingReleaseMigrations(db, b);
  assert.deepEqual(pending.map(step => step.journalId), ['extension:module/notes:notes-0001-locale']);
  await runMigrations([{ id: pending[0].journalId, path: join(b.directory, pending[0].path) }], url);
  // Crash after DDL, before the active pointer changes. A still matches its
  // own prefix but cannot be restarted on a possibly incompatible schema.
  await assert.rejects(pendingReleaseMigrations(db, a), /unmapped/i);
  await assert.rejects(pendingReleaseMigrations(db, b), /unmapped/i);
  await assert.rejects(registry.acceptRelease([a], { actorId: 'operator', expectedGeneration: first },
    tx => recordReleaseMigrations(tx, a, 'managed')), /unmapped/i);
  const second = await registry.acceptRelease([b], { actorId: 'operator', expectedGeneration: first },
    tx => recordReleaseMigrations(tx, b, 'managed'));
  await registry.acceptRelease([], { actorId: 'operator', expectedGeneration: second });
  await assert.rejects(pendingReleaseMigrations(db, a), /incompatible/i);
  await assert.rejects(pendingReleaseMigrations(db, await release('1.2.0', [old + ' ', next])), /incompatible/i);
  assert.deepEqual(await pendingReleaseMigrations(db, b), []);
  assert.equal((await client`SELECT title FROM notes WHERE id = 1`)[0].title, 'keep');
  await client`DELETE FROM _zveno_migrations WHERE id = ${steps[0].id}`;
  await assert.rejects(pendingReleaseMigrations(db, b), /journal/i);
});

test('upgrade recovers a sole adopted task owner without guessing across packages, SQL or later writes', postgresOnly, async t => {
  for (const ambiguous of [false, true]) {
    const { client, url } = await testSchema(t);
    await runMigrations(coreMigrations.filter(step => step.id < 'core-0013'), url);
    const hash = '0'.repeat(64);
    const [active] = await client`INSERT INTO extension_generations DEFAULT VALUES RETURNING id`;
    const keys = ['module/notes', 'module/notes-search-index', 'module/core-tools'];
    if (ambiguous) keys.push('module/notes-search');
    for (const [pos, key] of keys.entries()) {
      await client`INSERT INTO extension_publishers VALUES (${key}, 'example')`;
      await client`INSERT INTO extension_versions VALUES (${key}, '1.0.0', 'example', ${hash}, '{}')`;
      await client`INSERT INTO extension_packages VALUES (${active.id}, ${key}, '1.0.0', 'offline', true, '[]', ${pos})`;
    }
    await client`INSERT INTO _zveno_migrations (id) VALUES
      ('notes-search-index-v1'), ('notes-search-index-v2'), ('notes-ddl-v1'), ('core-tools-index-v1')`;
    await client`INSERT INTO extension_migrations VALUES ('module/notes', 0, 'notes-ddl-v1', 'notes-ddl-v1', ${hash})`;
    await client`INSERT INTO extension_adoptions (generation_id, source_hash, plan_digest, backup_ref, pinned_builtin)
      VALUES (${active.id}, ${hash}, ${hash}, ${hash}, false)`;
    await client`INSERT INTO _zveno_migrations (id, applied_at) VALUES ('notes-later-v1', now() + interval '1 minute')`;
    await runMigrations(coreMigrations, url);
    const expected = [['core-tools-index', 'module/core-tools']];
    if (!ambiguous) expected.push(['notes-search-index', 'module/notes']);
    assert.deepEqual((await client`SELECT * FROM extension_task_owners ORDER BY task_id`)
      .map(row => [row.task_id, row.package_key]), expected);
  }
});
