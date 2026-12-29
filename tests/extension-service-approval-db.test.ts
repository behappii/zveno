import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runReleaseServices } from '../scripts/lib/extension-services.ts';
import { postgresOnly, updateFixture } from './helpers/extension-update.ts';

async function fixture(t: test.TestContext) {
  const f = await updateFixture(t);
  const key = 'module/notes';
  const marker = join(f.temp, 'service-loaded');
  // Unlike table writes, advancing a sequence survives a rollback. This
  // distinguishes refusing to execute the SQL from undoing it afterwards.
  await f.client`CREATE SEQUENCE sql_probe`;
  const { install, approval } = await f.add({
    name: 'notes', version: '1.0.0', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    migrations: [{ id: 'notes-0000-init', path: 'migrations/0000_init.sql' }],
    backfills: [{ id: 'notes-seed', version: 1 }],
  }, {
    'server/index.js': 'throw Error("unexpected app import")',
    'migrations/0000_init.sql': "SELECT nextval('sql_probe'); CREATE TABLE notes_entries (title text);",
    'service/index.js': `import {appendFileSync} from "node:fs";
      import {sql} from "drizzle-orm";
      appendFileSync(${JSON.stringify(marker)}, "loaded");
      export default [{id:"notes-seed", version:1, async run(tx) {
        await tx.execute(sql.raw("INSERT INTO notes_entries VALUES ('ready')"));
        await tx.execute(sql.raw("SELECT pg_advisory_xact_lock(hashtextextended('notes:pause:' || current_schema(), 0))"));
      }}]`,
  }, {
    sql: true, service: true, data: { key, tables: ['notes_entries'], retention: [] },
    media: { formatVersion: 1, packageKey: key, sources: [] },
  });
  const generation = await f.change(install);
  const plan = await f.plan({ key, action: 'enable' });
  const run = () => runReleaseServices(f.ctx, plan, { databaseUrl: f.url });

  async function blockServices(lock: string, count: number, whileBlocked?: () => Promise<void>) {
    let running!: Promise<PromiseSettledResult<void>[]>;
    await f.client.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock} || current_schema(), 0))`;
      const attempts = Array.from({ length: count }, run);
      running = Promise.allSettled(attempts);
      const deadline = Date.now() + 15000;
      const stopped = Promise.race(attempts).then(() => assert.fail('service finished before reaching the lock'));
      for (;;) {
        const waiters = await Promise.race([stopped, tx`
          SELECT 1 FROM pg_locks a JOIN pg_locks b USING (locktype, database, classid, objid, objsubid)
          WHERE a.pid = pg_backend_pid() AND a.locktype = 'advisory' AND a.granted AND NOT b.granted
        `]);
        if (waiters.length === count) break;
        assert.ok(Date.now() < deadline, 'service must wait for the test lock');
        await delay(10);
      }
      await whileBlocked?.();
    });
    return running;
  }
  async function revokeWhileBlocked(lock: string, revoke: () => Promise<void>) {
    const [failure] = await blockServices(lock, 1, revoke);
    assert.equal(failure.status, 'rejected');
    assert.match(failure.reason.message, /Release service failed/);
    assert.equal((await f.registry.readActiveRelease()).generation, generation);
    assert.equal((await f.client`SELECT to_regclass('notes_entries') AS rel`)[0].rel, null);
    assert.equal((await f.client`SELECT 1 FROM extension_migrations`).length, 0);
    assert.equal((await f.client`SELECT 1 FROM extension_task_owners`).length, 0);
    assert.equal((await f.client`SELECT 1 FROM _zveno_migrations WHERE id LIKE '%notes%'`).length, 0);
  }
  const sqlRan = async () => (await f.client`SELECT is_called FROM sql_probe`)[0].is_called;
  return { marker, sqlRan, approval, save: f.save, revokeWhileBlocked, blockServices };
}

for (const permission of ['service', 'sql', 'publisher'] as const) {
  test(`revoke ${permission} while waiting for the migration lock before any service import or DDL`, postgresOnly, async t => {
    const f = await fixture(t);
    await f.revokeWhileBlocked('zveno:migrations:', async () => {
      if (permission !== 'publisher') delete f.approval[permission];
      await f.save(permission === 'publisher');
    });
    await assert.rejects(readFile(f.marker), { code: 'ENOENT' });
    assert.equal(await f.sqlRan(), false);
  });
}

test('revoking approval during a long task rolls back SQL, data and journals before commit', postgresOnly, async t => {
  const f = await fixture(t);
  await f.revokeWhileBlocked('notes:pause:', async () => {
    delete f.approval.service;
    await f.save();
  });
  assert.equal(await readFile(f.marker, 'utf8'), 'loaded');
  assert.equal(await f.sqlRan(), true);
});

test('only one of two waiting services may initialize the same task', postgresOnly, async t => {
  const f = await fixture(t);
  const results = await f.blockServices('zveno:migrations:', 2);
  assert.deepEqual(results.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(await readFile(f.marker, 'utf8'), 'loaded');
  assert.equal(await f.sqlRan(), true);
});
