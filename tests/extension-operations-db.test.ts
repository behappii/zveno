import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { postgresOnly, updateFixture } from './helpers/extension-update.ts';

async function fixture(t: test.TestContext) {
  const f = await updateFixture(t);
  const pkg = await f.add({ name: 'notes', version: '1.0.0' },
    { 'server/index.js': 'throw Error("the operator cannot import application code")' });
  const sessionId = randomUUID();
  await f.client`INSERT INTO sessions (id, user_id, token_hash, role_at_login, owner_epoch, expires_at)
    VALUES (${sessionId}, ${f.owner.ownerId}, 'session-private', 'admin', ${f.owner.epoch}, now() + interval '1 day')`;
  const actor = { ...f.owner, sessionId };
  const { createOperatorUpdates } = await import('../scripts/lib/extension-updates.ts');
  const service = createOperatorUpdates(f.ctx, actor);
  return { ...f, actor, pkg, service };
}

test('two confirmed plans for one generation admit one operation and keep its candidate private', postgresOnly, async t => {
  const { service, pkg, initial, registry, client } = await fixture(t);
  const plans = await Promise.all([service.planUpdate(pkg.install), service.planUpdate(pkg.install)]);
  assert.notEqual(plans[0].id, plans[1].id);
  assert.ok(plans[0].expiresAt instanceof Date && Number.isFinite(plans[0].expiresAt.getTime()));
  assert.equal(plans[0].digest, plans[1].digest);
  const results = await Promise.allSettled(plans.map(plan => service.applyUpdate(plan.id, initial)));
  const winner = results.findIndex(r => r.status === 'fulfilled');
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(String((results[1 - winner] as PromiseRejectedResult).reason), /already in progress/);
  const plan = plans[winner];
  const id = (results[winner] as PromiseFulfilledResult<string>).value;
  assert.equal(await service.applyUpdate(plan.id, initial), id);
  const op = await service.readOperation(id);
  assert.equal(op.stage, 'queued');
  assert.equal(op.digest, plan.digest);
  assert.equal(op.generation, initial);
  assert.notEqual(op.target, initial);
  assert.deepEqual((await registry.readActiveRelease()).packages, []);
  const next = await registry.readRelease(op.target);
  assert.equal(next.packages[0].sha256, pkg.sha256);
  assert.equal(next.packages[0].enabled, false);
  assert.equal((await client`SELECT 1 FROM extension_operations WHERE plan_id IS NOT NULL`).length, 1);
  await assert.rejects(registry.acceptRelease([], { actorId: 'offline', expectedGeneration: initial }), /in progress/);
  await assert.rejects(service.advance(id, 'queued', 'verified'), /transition/i);
  assert.equal((await service.readOperation(id)).stage, 'queued');
});

test('operator rejects invalid actions and stale plan approvals before creating any candidate', postgresOnly, async t => {
  const { service, pkg, dir, initial, save, client, actor } = await fixture(t);
  for (const extra of [{ url: 'https://example.test' }, { path: '/tmp/unknown' }, { sql: 'SELECT 1' },
    { command: 'unauthorized' }, { grants: [] }, { actor }]) {
    await assert.rejects(service.planUpdate({ ...pkg.install, ...extra }));
  }
  assert.equal((await client`SELECT 1 FROM extension_update_plans`).length, 0);
  const plan = await service.planUpdate(pkg.install);
  const apply = () => service.applyUpdate(plan.id, initial);
  await assert.rejects(service.applyUpdate(plan.id, randomUUID()), /generation/i);
  await save(true);
  await assert.rejects(apply());
  await save();
  pkg.approval.sql = true;
  await save();
  await assert.rejects(apply(), /changed/i);
  delete pkg.approval.sql;
  await save();
  const file = join(dir, pkg.sha256 + '.zip');
  const bytes = await readFile(file);
  await writeFile(file, Buffer.concat([bytes, Buffer.from([0])]));
  await assert.rejects(apply());
  await writeFile(file, bytes);
  await client`DELETE FROM sessions WHERE id = ${actor.sessionId}`;
  await assert.rejects(apply(), /authorization/i);
  assert.equal((await client`SELECT 1 FROM extension_operations WHERE plan_id IS NOT NULL`).length, 0);
  assert.equal((await client`SELECT 1 FROM extension_generations`).length, 1);
});

test('journal records exact steps once, from accepted approval to a single pointer swap', postgresOnly, async t => {
  const { service, pkg, initial, registry, client, actor } = await fixture(t);
  const plan = await service.planUpdate(pkg.install);
  const id = await service.applyUpdate(plan.id, initial);
  const op = await service.readOperation(id);
  const stages = ['queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating',
    'migrated', 'probing', 'verified', 'published', 'ready'] as const;
  const backupRef = 'd'.repeat(64);
  for (const [pos, prev] of stages.slice(0, -1).entries()) {
    const next = stages[pos + 1];
    if (next === 'backed-up') {
      await assert.rejects(service.advance(id, prev, next), /backup/i);
      await assert.rejects(service.advance(id, prev, next, '/tmp/not-a-backup'), /backup/i);
    }
    const step = () => service.advance(id, prev, next, next === 'backed-up' ? backupRef : undefined);
    assert.equal((await step()).stage, next);
    assert.equal((await step()).stage, next);
    const published = next === 'published' || next === 'ready';
    assert.equal((await registry.readActiveRelease()).generation, published ? op.target : initial);
  }
  assert.equal((await registry.readPreviousRelease(op.target)).generation, initial);
  const events = await client`SELECT * FROM extension_update_events WHERE operation_id = ${id} ORDER BY sequence`;
  assert.deepEqual(events.map(row => row.stage), stages);
  const [record] = await client`SELECT * FROM extension_operations WHERE id = ${id}`;
  assert.equal(record.backup_ref, backupRef);
  assert.equal(record.plan_digest, plan.digest);
  assert.equal(record.actor_id, String(actor.ownerId));
  assert.deepEqual(record.result, { outcome: 'ready', action: 'install', key: pkg.key });
  assert.doesNotMatch(JSON.stringify([events, record]), /session-private|owner@example|token|sql|catalog|password/i);
  await assert.rejects(service.applyUpdate(plan.id, initial), /generation/i);
});

test('expired approvals and a different fresh owner session do not authorize a queued plan', postgresOnly, async t => {
  const { service, pkg, initial, client, ctx, actor } = await fixture(t);
  const plan = await service.planUpdate(pkg.install);
  await client`UPDATE extension_update_plans SET expires_at = clock_timestamp() WHERE id = ${plan.id}`;
  await assert.rejects(service.applyUpdate(plan.id, initial), /expired/i);
  const second = await service.planUpdate(pkg.install);
  const [{ id: other }] = await client`INSERT INTO sessions (user_id, token_hash, role_at_login, owner_epoch, expires_at)
    VALUES (${actor.ownerId}, 'other', 'admin', ${actor.epoch}, now() + interval '1 day') RETURNING id`;
  const { createOperatorUpdates } = await import('../scripts/lib/extension-updates.ts');
  const alternate = createOperatorUpdates(ctx, { ...actor, sessionId: other });
  await assert.rejects(alternate.applyUpdate(second.id, initial), /authorization/i);
  const id = await service.applyUpdate(second.id, initial);
  await client`DELETE FROM sessions WHERE id = ${actor.sessionId}`;
  await assert.rejects(service.advance(id, 'queued', 'draining'), /authorization/i);
  assert.equal((await service.readOperation(id)).stage, 'queued');
});

test('publishing an unverified candidate never advances either the pointer or the audit stage', postgresOnly, async t => {
  const { service, pkg, initial, registry, client, root } = await fixture(t);
  const plan = await service.planUpdate(pkg.install);
  const id = await service.applyUpdate(plan.id, initial);
  for (const [from, to] of [
    ['queued', 'draining'], ['draining', 'drained'], ['drained', 'backing-up'], ['backing-up', 'backed-up'],
    ['backed-up', 'migrating'], ['migrating', 'migrated'], ['migrated', 'probing'], ['probing', 'verified'],
  ] as const) {
    await service.advance(id, from, to, to === 'backed-up' ? 'd'.repeat(64) : undefined);
  }
  const path = join(root, 'module', 'notes', '1.0.0', pkg.sha256, 'server', 'index.js');
  const bytes = await readFile(path);
  const { chmod } = await import('node:fs/promises');
  await chmod(path, 0o600);
  await writeFile(path, 'throw Error("modified")');
  await assert.rejects(service.advance(id, 'verified', 'published'));
  assert.equal((await registry.readActiveRelease()).generation, initial);
  assert.equal((await service.readOperation(id)).stage, 'verified');
  assert.equal((await client`SELECT 1 FROM extension_update_events WHERE stage = 'published'`).length, 0);
  await writeFile(path, bytes);
  await client`CREATE FUNCTION block_publication() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.stage = 'published' THEN RAISE EXCEPTION 'out of space'; END IF; RETURN NEW; END $$`;
  await client`CREATE TRIGGER stop_stage BEFORE INSERT ON extension_update_events
    FOR EACH ROW EXECUTE FUNCTION block_publication()`;
  await assert.rejects(service.advance(id, 'verified', 'published'));
  assert.equal((await registry.readActiveRelease()).generation, initial);
  assert.equal((await service.readOperation(id)).stage, 'verified');
  await client`DROP TRIGGER stop_stage ON extension_update_events`;
  const published = await service.advance(id, 'verified', 'published');
  assert.equal((await registry.readActiveRelease()).generation, published.target);
});

test('rollback pins the previous signed package and refuses unrelated history or a changed publisher', postgresOnly, async t => {
  const { service, pkg, change, add, save, registry } = await fixture(t);
  const { key } = pkg;
  await change(pkg.install);
  await change({ key, action: 'enable' });
  await assert.rejects(service.planUpdate({ action: 'rollback', key }), /previous/i);
  const second = await add({ name: 'notes', version: '1.0.1' }, { 'server/index.js': 'throw Error()' });
  const generation = await change({ key, action: 'update', sha256: second.sha256 });
  const plan = await service.planUpdate({ key, action: 'rollback' });
  await save(true);
  await assert.rejects(service.applyUpdate(plan.id, generation));
  await save();
  const id = await service.applyUpdate(plan.id, generation);
  const { target } = await service.readOperation(id);
  assert.equal((await registry.readRelease(target)).packages[0].sha256, pkg.sha256);
  assert.equal((await registry.readActiveRelease()).packages[0].sha256, second.sha256);
});

test('the journal cannot report a completed migration while a signed SQL step is pending', postgresOnly, async t => {
  const { service, change, add, ctx, url, client } = await fixture(t);
  const key = 'module/entries';
  const sql = await add({
    name: 'entries', version: '1.0.0', capabilities: ['database'],
    migrations: [{ id: 'entries-0000-initial', path: 'migrations/0000_initial.sql' }],
  }, {
    'server/index.js': 'throw Error()',
    'migrations/0000_initial.sql': 'CREATE TABLE entries_test (id integer PRIMARY KEY);',
  }, {
    sql: true, data: { key, tables: ['entries_test'], retention: [] },
    media: { formatVersion: 1, packageKey: key, sources: [] },
  });
  const generation = await change(sql.install);
  const request = { key, action: 'enable' as const };
  const approval = await service.planUpdate(request);
  const op = await service.applyUpdate(approval.id, generation);
  await service.advance(op, 'queued', 'draining');
  await service.advance(op, 'draining', 'drained');
  await service.advance(op, 'drained', 'backing-up');
  await service.advance(op, 'backing-up', 'backed-up', 'b'.repeat(64));
  await service.advance(op, 'backed-up', 'migrating');
  await assert.rejects(service.advance(op, 'migrating', 'migrated'), /incomplete/);
  const { runReleaseServices } = await import('../scripts/lib/extension-services.ts');
  const { planReleaseChange } = await import('../scripts/lib/extension-lifecycle.ts');
  const before = await planReleaseChange(ctx, request);
  await assert.rejects(runReleaseServices(ctx, before, { databaseUrl: url }), /service failed/);
  await assert.rejects(runReleaseServices(ctx, before, { databaseUrl: url, operationId: randomUUID() }), /service failed/);
  const { target } = await service.readOperation(op);
  await client`UPDATE extension_packages SET grants = '[]'::jsonb WHERE generation_id = ${target}`;
  await assert.rejects(runReleaseServices(ctx, before, { databaseUrl: url, operationId: op }), /service failed/);
  assert.equal((await client`SELECT to_regclass('entries_test') AS rel`)[0].rel, null);
  await client`UPDATE extension_packages SET grants = '["database"]'::jsonb WHERE generation_id = ${target}`;
  await runReleaseServices(ctx, before, { databaseUrl: url, operationId: op });
  const migrated = await service.advance(op, 'migrating', 'migrated');
  assert.equal(migrated.digest, approval.digest);
  assert.equal(migrated.stage, 'migrated');
});

test('retrying removal never retires a queued reinstall of the same version', postgresOnly, async t => {
  const { retireReleaseFiles, readReleaseDirectory } = await import('@zveno/extension-runtime');
  const { db, service, pkg, change, registry, root } = await fixture(t);
  await change(pkg.install);
  const removed = await change({ key: pkg.key, action: 'remove' });
  const plan = await service.planUpdate(pkg.install);
  const op = await service.readOperation(await service.applyUpdate(plan.id, removed));
  const [target] = (await registry.readRelease(op.target)).packages;
  await assert.rejects(retireReleaseFiles(db, root, removed, pkg.key), /progress/);
  await readReleaseDirectory(root, target);
});

test('operator rechecks the exact staged candidate before maintenance', postgresOnly, async t => {
  const { service, pkg, initial, client } = await fixture(t);
  const plan = await service.planUpdate(pkg.install);
  const op = await service.readOperation(await service.applyUpdate(plan.id, initial));
  await client`UPDATE extension_packages SET enabled = true WHERE generation_id = ${op.target}`;
  await assert.rejects(service.advance(op.id, 'queued', 'draining'), /candidate/i);
  assert.equal((await service.readOperation(op.id)).stage, 'queued');
});

test('a revoked publisher cannot release traffic even after the pointer has switched', postgresOnly, async t => {
  const { service, pkg, change, save } = await fixture(t);
  const generation = await change(pkg.install);
  const plan = await service.planUpdate({ key: pkg.key, action: 'enable' });
  const id = await service.applyUpdate(plan.id, generation);
  for (const [from, to] of [
    ['queued', 'draining'], ['draining', 'drained'], ['drained', 'backing-up'], ['backing-up', 'backed-up'],
    ['backed-up', 'migrating'], ['migrating', 'migrated'], ['migrated', 'probing'], ['probing', 'verified'],
    ['verified', 'published'],
  ] as const) {
    await service.advance(id, from, to, to === 'backed-up' ? 'd'.repeat(64) : undefined);
  }
  await save(true);
  await assert.rejects(service.advance(id, 'published', 'ready'));
  assert.equal((await service.readOperation(id)).stage, 'published');
  await save();
  pkg.approval.sql = true;
  await save();
  await assert.rejects(service.advance(id, 'published', 'ready'), /changed/);
  assert.equal((await service.readOperation(id)).stage, 'published');
});

test('a managed purge cannot carry an unapproved active package into a new release', postgresOnly, async t => {
  const { registerDataPolicy } = await import('@zveno/extension-runtime');
  const { service, pkg, change, add, save, client, db } = await fixture(t);
  await change(pkg.install);
  const other = await add({ name: 'other', version: '1.0.0' }, { 'server/index.js': 'throw Error()' });
  await change(other.install);
  const generation = await change({ key: other.key, action: 'enable' });
  await client`CREATE TABLE notes (id integer PRIMARY KEY)`;
  await db.transaction(tx => registerDataPolicy(tx, pkg.key, pkg.sha256, { key: pkg.key, tables: ['notes'], retention: [] }));
  const plan = await service.planUpdate({ action: 'purge', key: pkg.key });
  await save(true);
  await assert.rejects(service.applyUpdate(plan.id, generation));
  assert.equal((await client`SELECT 1 FROM extension_operations WHERE plan_id IS NOT NULL`).length, 0);
});
