import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sql } from 'drizzle-orm';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations, type MigrationBackfill } from '../packages/db/src/migrate.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };
const migrations = coreMigrations.filter(({ id }) => id === 'core-0003-themes');

test('invalid backfills and recovery requests fail before opening the database', async () => {
  const url = 'postgres://[invalid';
  const task: MigrationBackfill = { id: 'example-index', version: 1, async run() {} };
  for (const id of ['', 'example', '-index', 'Example-index', 'example--index', 'example-bad id', 'example-index-']) {
    await assert.rejects(runMigrations([], url, { backfills: [{ ...task, id }] }), /invalid backfill id/i);
  }
  for (const version of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(runMigrations([], url, { backfills: [{ ...task, version }] }), /invalid backfill version/i);
  }
  await assert.rejects(runMigrations([], url, { backfills: [task, { ...task, version: 2 }] }), /duplicate backfill/i);
  for (const id of [task.id, 'example-index-v1', 'example-index-v2']) {
    await assert.rejects(runMigrations([{ id, path: 'unused' }], url, { backfills: [task] }), /conflict.*migration/i);
  }
  for (const forceBackfill of ['', 'example', 'example-index-v1', 'unknown-task']) {
    await assert.rejects(runMigrations([], url, { backfills: [{ ...task, allowForce: true }], forceBackfill }), /unknown backfill/i);
  }
  await assert.rejects(runMigrations([], url, { backfills: [task], forceBackfill: task.id }), /not allowed/i);
});

test('concurrent migrations run each backfill version once in order under the schema lock', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  const calls: string[] = [];
  async function checkLock() {
    const [row] = await client`
      SELECT pg_try_advisory_xact_lock(hashtextextended('zveno:migrations:' || current_schema(), 0)) AS available
    `;
    assert.equal(row.available, false);
  }
  const first: MigrationBackfill = {
    id: 'example-themes', version: 1,
    async run(tx) {
      await checkLock();
      await tx.execute(sql`INSERT INTO themes (name, version, manifest) VALUES ('sample', '1', '{}')`);
      calls.push('first');
    },
  };
  const second: MigrationBackfill = {
    id: 'example-catalog', version: 1, allowForce: true,
    async run(tx) {
      await tx.execute(sql`UPDATE themes SET version = (version::int + 1)::text WHERE name = 'sample'`);
      calls.push('second');
    },
  };
  const migrate = (version: number, forceBackfill?: string) => runMigrations(migrations, url, {
    backfills: [first, { ...second, version }], forceBackfill,
    async after(db) {
      await checkLock();
      await db.transaction(async tx => {
        const [row] = await tx.execute(sql`SELECT version FROM themes WHERE name = 'sample'`);
        calls.push(`after-${row.version}`);
      });
    },
  });
  await Promise.all([migrate(1), migrate(1)]);
  assert.deepEqual(calls, ['first', 'second', 'after-2', 'after-2']);
  const [row] = await client`
    SELECT t.xmin = m.xmin AS atomic FROM themes t, _zveno_migrations m
    WHERE t.name = 'sample' AND m.id = 'example-catalog-v1'
  `;
  assert.equal(row.atomic, true);

  calls.length = 0;
  await migrate(2);
  await migrate(2, second.id);
  await migrate(2);
  assert.deepEqual(calls, ['second', 'after-3', 'second', 'after-4', 'after-4']);
  const markers = await client`SELECT id FROM _zveno_migrations ORDER BY id`;
  assert.deepEqual(markers.map(row => row.id), [
    'core-0003-themes', 'example-catalog-v1', 'example-catalog-v2', 'example-themes-v1',
  ]);
});

test('a newer backfill blocks downgrades before SQL, other tasks and recovery', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  const calls: string[] = [];
  const task = (id: string, version: number): MigrationBackfill => ({
    id, version, allowForce: true, async run() { calls.push(`${id}-v${version}`); },
  });
  const id = 'example-index';
  await runMigrations([], url, { backfills: [
    task('example-index-v99', 15), task('foreign-example-index', 20), task(id, 2),
  ] });
  await runMigrations([], url, { backfills: [task(id, 10)] });
  assert.deepEqual(calls, ['example-index-v99-v15', 'foreign-example-index-v20', 'example-index-v2', 'example-index-v10']);

  calls.length = 0;
  const journal = () => client`SELECT id, xmin::text FROM _zveno_migrations ORDER BY id`;
  const before = await journal();
  for (const version of [2, 9]) {
    for (const forceBackfill of [undefined, id]) {
      await assert.rejects(runMigrations(migrations, url, {
        backfills: [task('example-start', 1), task(id, version)], forceBackfill,
        async after() { calls.push('after'); },
      }), /example-index.*10/);
    }
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await journal(), before);
  assert.equal((await client`SELECT to_regclass('themes') AS name`)[0].name, null);

  await runMigrations(migrations, url);
  await runMigrations([], url, async () => { calls.push('legacy'); });
  assert.deepEqual(calls, ['legacy']);
  assert.equal((await client`SELECT to_regclass('themes') AS name`)[0].name, 'themes');
});

test('a failed backfill rolls back its data and marker, then resumes after completed tasks', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  const calls: string[] = [];
  const migrate = (fail: boolean, forceBackfill?: string) => runMigrations(migrations, url, {
    backfills: [
      { id: 'example-start', version: 1, async run() { calls.push('start'); } },
      {
        id: 'example-themes', version: 1, allowForce: true,
        async run(tx) {
          await tx.execute(sql`INSERT INTO themes (name, version, manifest) VALUES ('sample', '1', '{}')
            ON CONFLICT (name) DO UPDATE SET version = '2'`);
          if (fail) throw new Error('injected failure');
          calls.push('success');
        },
      },
      { id: 'example-end', version: 1, async run() { calls.push('end'); } },
    ],
    forceBackfill,
    async after() { calls.push('after'); },
  });
  await assert.rejects(migrate(true), /injected failure/);
  assert.deepEqual(calls, ['start']);
  assert.equal((await client`SELECT * FROM themes`).length, 0);
  const markers = await client`SELECT id FROM _zveno_migrations ORDER BY id`;
  assert.deepEqual(markers.map(row => row.id), ['core-0003-themes', 'example-start-v1']);
  await migrate(false);
  assert.deepEqual(calls, ['start', 'success', 'end', 'after']);
  await assert.rejects(migrate(true, 'example-themes'), /injected failure/);
  await migrate(false);
  assert.deepEqual(calls, ['start', 'success', 'end', 'after', 'after']);
  assert.equal((await client`SELECT version FROM themes`)[0].version, '1');
});

test('the legacy callback still runs and its existing CMS marker is reused', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations([], url, async db => {
    await db.transaction(async tx => {
      await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES ('cms-localized-settings-v1')`);
    });
  });
  await runMigrations([], url, {
    backfills: [{ id: 'cms-localized-settings', version: 1, async run() { assert.fail('already applied'); } }],
  });
  assert.equal((await client`SELECT * FROM _zveno_migrations`).length, 1);
});
