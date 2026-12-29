import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations, type MigrationQueries } from '@zveno/db/migrate';
import {
  createReleaseRegistry, pendingReleaseMigrations, stageReleasePackage,
} from '@zveno/extension-runtime';
import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
import type { ModuleBackfill } from '@zveno/module-kit';
import { pendingServiceTasks, runManagedMigrations } from '../scripts/lib/managed-migrations.ts';
import { testSchema } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };
const site = { name: 'Test site', locales: ['ru', 'en'], defaultLocale: 'ru' };
const migrations = [
  { id: 'notes-0000-init', path: 'migrations/0000_notes.sql' },
  { id: 'notes-0001-locale', path: 'migrations/0001_locale.sql' },
];
const backfills = [{ id: 'notes-seed', version: 1 }, { id: 'notes-index', version: 2 }];

async function fixture(t: test.TestContext, secondMigration = 'ALTER TABLE notes ADD COLUMN locale text;') {
  const { url, client, connect } = await testSchema(t);
  const temp = await mkdtemp(join(tmpdir(), 'zveno-managed-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await runMigrations(coreMigrations, url);
  const db = connect();
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  const [{ id: ownerId }] = await client`INSERT INTO users (email, role) VALUES ('owner@example.test', 'admin') RETURNING id`;
  const { epoch } = await assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'operator' });
  const root = join(temp, 'extensions');
  const registry = createReleaseRegistry(db, root);
  const { build, trust } = testPublisher();
  const old = await stageReleasePackage(root, build({ name: 'notes', version: '1.0.0' }), trust);
  const generation = await registry.acceptRelease([{ ...old, enabled: true, grants: [], source: 'offline' }],
    { actorId: 'operator', expectedGeneration: null });
  const staged = await stageReleasePackage(root, build({
    name: 'notes', version: '1.1.0', capabilities: ['database'], migrations, backfills,
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
  }, {
    'server/index.js': 'throw Error("unexpected server import")',
    'service/index.js': 'throw Error("unexpected service import")',
    [migrations[0].path]: 'CREATE TABLE notes (title text);',
    [migrations[1].path]: secondMigration,
  }), trust);
  const pkg = { ...staged, source: 'offline', enabled: true, grants: ['database'] };
  const calls: string[] = [];
  const tasks: ModuleBackfill[] = [
    { ...backfills[0], async run(tx, context) {
      assert.deepEqual(context, site);
      await (tx as MigrationQueries).execute(sql`INSERT INTO notes VALUES ('keep', ${context.defaultLocale})`);
      calls.push('seed');
    } },
    { ...backfills[1], async run() { calls.push('index'); } },
  ];
  const input = {
    url, root, site, pkg, generation, owner: { siteId, ownerId, epoch },
    sqlApproved: true, serviceApproved: true, tasks,
  };
  async function unchanged() {
    assert.equal((await client`SELECT to_regclass('notes') AS name`)[0].name, null);
    assert.equal((await client`SELECT id FROM _zveno_migrations WHERE id LIKE '%notes%'`).length, 0);
    assert.equal((await client`SELECT 1 FROM extension_migrations`).length, 0);
    assert.equal((await client`SELECT 1 FROM extension_task_owners`).length, 0);
  }
  return { db, client, registry, input, tasks, calls, unchanged };
}

test('a failed managed service task rolls back the release SQL, data and journals', postgresOnly, async t => {
  const { input, client, tasks, calls, unchanged } = await fixture(t);
  await client`CREATE TABLE existing_data (value text)`;
  await assert.rejects(runManagedMigrations({ ...input, tasks: [
    tasks[0],
    { ...tasks[1], async run(tx) {
      await (tx as MigrationQueries).execute(sql`INSERT INTO existing_data VALUES ('rollback')`);
      throw new Error('injected failure');
    } },
  ] }), /injected failure/);
  assert.deepEqual(calls, ['seed']);
  await unchanged();
  assert.equal((await client`SELECT * FROM existing_data`).length, 0);
  await runManagedMigrations(input);
  assert.deepEqual(calls, ['seed', 'seed', 'index']);
});

test('a migration file cannot commit part of a managed transaction', postgresOnly, async t => {
  const { input, unchanged, calls } = await fixture(t, 'BEGIN; ALTER TABLE notes ADD COLUMN locale text; COMMIT;');
  await assert.rejects(runManagedMigrations({
    ...input,
    tasks: [input.tasks[0], { ...input.tasks[1], async run() { throw new Error('injected task failure'); } }],
  }), /transaction command/i);
  assert.deepEqual(calls, []);
  await unchanged();
});

test('managed SQL accepts multi-statement files and nested DO blocks from CMS', postgresOnly, async t => {
  const { db, input, registry, client } = await fixture(t);
  const { root, generation } = input;
  const { build, trust } = testPublisher();
  const cms = new URL('../modules/cms/', import.meta.url);
  const { migrations }: { migrations: { id: string; path: string }[] } =
    JSON.parse(await readFile(new URL('extension.json', cms), 'utf8'));
  const files: Record<string, Buffer | string> = { 'server/index.js': 'throw Error()' };
  for (const { path } of migrations) files[path] = await readFile(new URL(path, cms));
  const staged = await stageReleasePackage(root, build({
    name: 'cms', version: '1.0.0', capabilities: ['database'], migrations,
  }, files), trust);
  const pkg = { ...staged, source: 'offline', enabled: true, grants: ['database'] };
  const installed = await registry.acceptRelease([{ ...pkg, enabled: false, grants: [] }],
    { actorId: 'operator', expectedGeneration: generation });
  await runManagedMigrations({ ...input, pkg, generation: installed, tasks: [], serviceApproved: false });
  assert.deepEqual(await pendingReleaseMigrations(db, pkg), []);
  assert.equal((await client`SELECT 1 FROM extension_migrations`).length, migrations.length);
  assert.equal((await client`SELECT 1 FROM entries JOIN revisions ON entries.id = revisions.entry_id`).length, 0);
});

test('a failure restoring deployment grants rolls back both grant phases, SQL and tasks', postgresOnly, async t => {
  const { input, client, calls, unchanged } = await fixture(t);
  await client`CREATE TABLE grant_phases (phase text)`;
  const [original] = await client`SELECT current_setting('search_path') AS path`;
  const run = (fail: boolean) => runManagedMigrations({
    ...input,
    async deployGrants(db, phase) {
      await db.transaction(async tx => {
        const [scope] = await tx.execute(sql`SELECT current_setting('search_path') AS path`);
        assert.equal(scope.path, original.path);
        await tx.execute(sql`INSERT INTO grant_phases VALUES (${phase})`);
        if (phase === 'after') {
          assert.equal((await tx.execute(sql`SELECT 1 FROM extension_migrations`)).length, 2);
          assert.equal((await tx.execute(sql`SELECT 1 FROM _zveno_migrations WHERE id LIKE '%notes%'`)).length, 4);
        }
        await tx.execute(sql`SET LOCAL search_path = pg_catalog`);
        if (phase === 'after' && fail) throw new Error('injected grant failure');
      });
    },
  });
  await assert.rejects(run(true), /injected grant failure/);
  assert.deepEqual(calls, ['seed', 'index']);
  await unchanged();
  assert.equal((await client`SELECT 1 FROM grant_phases`).length, 0);
  await run(false);
  const phases = await client`SELECT phase, grant_phases.xmin = notes.xmin AS atomic
    FROM grant_phases CROSS JOIN notes ORDER BY phase`;
  assert.deepEqual([...phases], [{ phase: 'after', atomic: true }, { phase: 'before', atomic: true }]);
  assert.deepEqual(calls, ['seed', 'index', 'seed', 'index']);
});

test('concurrent retries share the source migration lock and commit one transaction', postgresOnly, async t => {
  const { db, client, input, tasks, calls } = await fixture(t);
  const phases: { phase: string; pid: unknown }[] = [];
  const run = () => runManagedMigrations({
    ...input,
    async deployGrants(db, phase) {
      const [locks] = await client`SELECT pg_try_advisory_xact_lock(
        hashtextextended('zveno:migrations:' || current_schema(), 0)) AS available`;
      assert.equal(locks.available, false);
      await db.transaction(async tx => {
        const [session] = await tx.execute(sql`SELECT pg_backend_pid() AS pid`);
        phases.push({ phase, pid: session.pid });
      });
    },
    tasks: [tasks[0], { ...tasks[1], async run(tx) {
      const [locks] = await client`SELECT pg_try_advisory_xact_lock(
        hashtextextended('zveno:extensions:' || current_schema(), 0)) AS available`;
      assert.equal(locks.available, false);
      await assert.rejects(client`SELECT * FROM extension_site FOR UPDATE NOWAIT`, { code: '55P03' });
      await assert.rejects(client`SELECT * FROM users FOR UPDATE NOWAIT`, { code: '55P03' });
      const [session] = await (tx as MigrationQueries).execute(sql`SELECT pg_backend_pid() AS pid,
        current_setting('transaction_isolation') AS isolation`);
      assert.equal(session.isolation, 'read committed');
      assert.deepEqual(phases, [{ phase: 'before', pid: session.pid }]);
      calls.push('index');
    } }],
  });
  await Promise.all([run(), run()]);
  assert.deepEqual(calls, ['seed', 'index']);
  assert.deepEqual(phases.map(p => p.phase), ['before', 'after', 'before', 'after']);
  assert.equal(phases[0].pid, phases[1].pid);
  assert.equal(phases[2].pid, phases[3].pid);
  const [note] = await client`SELECT title, locale, xmin::text AS xid FROM notes`;
  assert.equal(note.title, 'keep');
  assert.equal(note.locale, site.defaultLocale);
  const rows = await client`SELECT id, xmin::text AS xid FROM _zveno_migrations WHERE id LIKE '%notes%' ORDER BY id`;
  assert.deepEqual(rows.map(row => row.id), [
    'extension:module/notes:notes-0000-init', 'extension:module/notes:notes-0001-locale', 'notes-index-v2', 'notes-seed-v1',
  ]);
  const history = await client`SELECT journal_id, xmin::text AS xid FROM extension_migrations ORDER BY position`;
  assert.deepEqual(history.map(row => row.journal_id), rows.slice(0, 2).map(row => row.id));
  const owners = await client`SELECT task_id, xmin::text AS xid FROM extension_task_owners ORDER BY task_id`;
  assert.deepEqual(owners.map(row => row.task_id), ['notes-index', 'notes-seed']);
  assert.ok([...rows, ...history, ...owners].every(row => row.xid === note.xid));
  assert.deepEqual(await pendingReleaseMigrations(db, input.pkg), []);
  assert.deepEqual(await pendingServiceTasks(db, input.pkg), []);
  await runManagedMigrations({ ...input, tasks: [], sqlApproved: false, serviceApproved: false });
  assert.equal((await client`SELECT 1 FROM notes`).length, 1);
});

test('check both approvals and the entire signed task list before any writes', postgresOnly, async t => {
  const { input, tasks, calls, unchanged } = await fixture(t);
  const prepared = { ...input, async deployGrants() { calls.push('grant'); } };
  await assert.rejects(runManagedMigrations({ ...prepared, sqlApproved: false }), /SQL approval/i);
  await assert.rejects(runManagedMigrations({ ...prepared, serviceApproved: false }), /service approval/i);
  for (const invalid of [
    [], [tasks[0]], [tasks[1], tasks[0]], [...tasks, tasks[0]], [tasks[0], { ...tasks[1], version: 1 }],
    [tasks[0], { ...tasks[1], id: 'notes-unknown' }], [tasks[0], { ...tasks[1], run: null as never }],
  ]) await assert.rejects(runManagedMigrations({ ...prepared, tasks: invalid }), /service|backfill/i);
  assert.deepEqual(calls, []);
  await unchanged();
});

test('reject stale owner, generation, disabled or absent package and modified SQL', postgresOnly, async t => {
  const { input, registry, calls, unchanged } = await fixture(t);
  const { generation, pkg, owner } = input;
  await assert.rejects(runManagedMigrations({ ...input, generation: randomUUID() }), /generation/i);
  for (const expired of [{ siteId: randomUUID() }, { epoch: randomUUID() }, { ownerId: owner.ownerId + 1 }]) {
    await assert.rejects(runManagedMigrations({ ...input, owner: { ...owner, ...expired } }), /owner/i);
  }
  await assert.rejects(runManagedMigrations({ ...input, pkg: { ...pkg, enabled: false } }), /disabled|enabled/i);
  const path = join(pkg.directory, migrations[1].path);
  await chmod(path, 0o600);
  await writeFile(path, 'ALTER TABLE notes ADD COLUMN hacked text;');
  await assert.rejects(runManagedMigrations(input), /SHA-256/);
  const empty = await registry.acceptRelease([], { actorId: 'operator', expectedGeneration: generation });
  await assert.rejects(runManagedMigrations({ ...input, generation: empty }), /installed/i);
  assert.deepEqual(calls, []);
  await unchanged();
});

test('the owner and generation stay locked through both deployment phases', postgresOnly, async t => {
  const { input, client } = await fixture(t);
  const phases: string[] = [];
  await runManagedMigrations({
    ...input,
    async deployGrants(_, phase) {
      const [locks] = await client`SELECT pg_try_advisory_xact_lock(
        hashtextextended('zveno:extensions:' || current_schema(), 0)) AS available`;
      assert.equal(locks.available, false);
      await assert.rejects(client`SELECT * FROM extension_site FOR UPDATE NOWAIT`, { code: '55P03' });
      await assert.rejects(client`SELECT * FROM users FOR UPDATE NOWAIT`, { code: '55P03' });
      phases.push(phase);
    },
  });
  assert.deepEqual(phases, ['before', 'after']);
});

test('legacy backfills keep their journal, newer markers and retained SQL block execution', postgresOnly, async t => {
  const { db, input, client, calls } = await fixture(t);
  const { pkg } = input;
  await runMigrations([], input.url, { backfills: [
    { ...backfills[0], async run() {} }, { ...backfills[1], version: 1, async run() {} },
    { id: 'notes-index-v99', version: 15, async run() {} },
  ] });
  await assert.rejects(pendingServiceTasks(db, pkg), /task owner/i);
  const { claimServiceTasks } = await import('@zveno/extension-runtime');
  await db.transaction(tx => claimServiceTasks(tx, 'module/notes', backfills));
  assert.deepEqual(await pendingServiceTasks(db, pkg), [backfills[1]]);
  await runManagedMigrations(input);
  assert.deepEqual(calls, ['index']);
  assert.equal((await client`SELECT id FROM _zveno_migrations WHERE id LIKE 'notes-%'`).length, 4);
  await client`INSERT INTO _zveno_migrations (id) VALUES ('notes-index-v10')`;
  await assert.rejects(pendingServiceTasks(db, pkg), /downgrade/i);
  await assert.rejects(runManagedMigrations(input), /downgrade/i);
  await client`DELETE FROM _zveno_migrations WHERE id = 'notes-index-v10'`;
  await client`INSERT INTO extension_migrations (package_key, position, migration_id, journal_id, sha256)
    VALUES ('module/notes', 2, 'notes-index-v1', 'notes-index-v1', ${'0'.repeat(64)})`;
  await assert.rejects(pendingServiceTasks(db, pkg), /Конфликт журнала миграций/);
});

test('removed modules keep their task and migration names despite overlapping prefixes', postgresOnly, async t => {
  const { db, registry, input } = await fixture(t);
  const { root, generation } = input;
  const { build, trust } = testPublisher();
  const task = { id: 'notes-0000-init', version: 1 };
  const entrypoints = { server: 'server/index.js', service: 'service/index.js' } as const;
  const files = { 'server/index.js': 'throw Error()', 'service/index.js': 'throw Error()' };
  const options = { version: '2.0.0', capabilities: ['database'], migrations: [] };
  const receipt = { source: 'offline', enabled: false, grants: [] };
  const service = async (name: string, id: string) => ({
    ...await stageReleasePackage(root, build({
      ...options, name, entrypoints, backfills: [{ ...task, id }],
    }, files), trust),
    ...receipt,
  });
  const sqlOnly = {
    ...await stageReleasePackage(root, build({
      ...options, name: 'notes-archive', migrations: [{ id: 'notes-archive-0000-index-v1', path: 'migrations/0000_index.sql' }],
    }, { 'server/index.js': 'throw Error()', 'migrations/0000_index.sql': 'SELECT 1' }), trust),
    ...receipt,
  };
  const installed = await registry.acceptRelease([await service('notes-0000', task.id), sqlOnly],
    { actorId: 'operator', expectedGeneration: generation });
  await registry.acceptRelease([], { actorId: 'operator', expectedGeneration: installed });
  await assert.rejects(pendingServiceTasks(db, input.pkg), /Конфликт журнала миграций/);
  const claimed = await service('notes', task.id);
  await assert.rejects(pendingServiceTasks(db, claimed), /Конфликт задания/);
  const renamed = await service('notes-archive-0000', 'notes-archive-0000-index');
  await assert.rejects(pendingServiceTasks(db, renamed), /Конфликт журнала миграций/);
});
