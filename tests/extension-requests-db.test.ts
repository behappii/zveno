import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import type { ExtensionCommand, ExtensionReply, UpdateActor } from '@zveno/extension-runtime';
import { testSchema } from './helpers/database.ts';
import { postgresOnly, updateFixture } from './helpers/extension-update.ts';

async function fixture(t: test.TestContext) {
  const f = await updateFixture(t);
  const { client, owner } = f;
  const login = async () => {
    const [session] = await client`
      INSERT INTO sessions (user_id, token_hash, role_at_login, owner_epoch, expires_at)
      VALUES (${owner.ownerId}, ${randomUUID()}, 'admin', ${owner.epoch}, now() + interval '1 day') RETURNING id
    `;
    return { ...owner, sessionId: String(session.id) };
  };
  const actor = await login();
  const raw = async (command: unknown) => {
    const [row] = await client`
      INSERT INTO extension_requests (site_id, owner_id, owner_epoch, session_id, command)
      VALUES (${actor.siteId}, ${actor.ownerId}, ${actor.epoch}, ${actor.sessionId}, ${JSON.stringify(command)}::text::jsonb)
      RETURNING id
    `;
    return String(row.id);
  };
  return { ...f, actor, login, raw };
}

test('upgrading a nonempty inbox preserves every legacy field and leaves the command empty', postgresOnly, async t => {
  const { url, client } = await testSchema(t);
  const migration = coreMigrations.findIndex(step => step.id === 'core-0015-extension-requests');
  assert.ok(migration > 0);
  await runMigrations(coreMigrations.slice(0, migration), url);
  const [before] = await client`
    INSERT INTO extension_requests (plan_id, actor_id, package_key, version, action)
    VALUES (gen_random_uuid(), 'web', 'module/notes', '1.0.0', 'enable') RETURNING *
  `;
  await runMigrations(coreMigrations, url);
  const [after] = await client`
    SELECT id, plan_id, actor_id, package_key, version, action, created_at FROM extension_requests
    WHERE command IS NULL AND session_id IS NULL AND processed_at IS NULL
  `;
  assert.deepEqual(after, before);
});

test('the inbox preserves legacy requests, limits payloads and bounds the unattended queue', postgresOnly, async t => {
  const { client, raw, initial, db, actor } = await fixture(t);
  const [legacy] = await client`
    INSERT INTO extension_requests (plan_id, actor_id, package_key, version, action)
    VALUES (gen_random_uuid(), 'web', 'module/notes', '1.0.0', 'install') RETURNING id
  `;
  const command = { kind: 'plan', generation: initial, request: { action: 'enable', key: 'module/notes' } } as const;
  const id = await raw(command);
  assert.notEqual(id, legacy.id);
  await assert.rejects(client`UPDATE extension_requests SET action = 'install' WHERE id = ${id}`, { code: '23514' });
  for (let i = 1; i < 128; i++) await raw(command);
  await assert.rejects(raw(command), { code: '23505' });
  await assert.rejects(raw({ value: 'x'.repeat(2048) }), { code: '23514' });
  const { postExtensionCommand } = await import('@zveno/extension-runtime');
  await assert.rejects(postExtensionCommand(db, actor, command), /full/);
  await client`UPDATE extension_requests SET processed_at = clock_timestamp() WHERE id = ${id}`;
  assert.ok(await postExtensionCommand(db, actor, command));
});

const app = { 'server/index.js': 'throw Error("unexpected import")' };

async function inbox(t: test.TestContext) {
  const f = await fixture(t);
  const { db, ctx, initial, actor } = f;
  const { postExtensionCommand, readExtensionReply, readExtensionStatus } = await import('@zveno/extension-runtime');
  const { processExtensionCommand } = await import('../scripts/lib/extension-inbox.ts');
  const pkg = await f.add({ name: 'notes', version: '1.0.0', capabilities: ['mail'] }, app);
  const install = { kind: 'plan', generation: initial, request: pkg.install } as const;
  const post = (command: ExtensionCommand, who = actor) => postExtensionCommand(db, who, command);
  const read = (id: string, who = actor) => readExtensionReply(db, who, id);
  const process = (enabled = true) => processExtensionCommand(ctx, { enabled });
  async function send(command: ExtensionCommand, who: UpdateActor = actor, enabled = true) {
    const id = await post(command, who);
    assert.equal(await read(id), null);
    assert.ok(await process(enabled));
    const reply = await read(id, who);
    assert.ok(reply);
    return reply;
  }
  return { ...f, pkg, install, post, read, process, send, status: (id: string) => readExtensionStatus(db, id) };
}

function confirm(reply: ExtensionReply, confirmGrants = false) {
  assert.ok(reply.status === 'planned');
  const { id: planId, generation, digest } = reply.plan;
  return { kind: 'apply', planId, generation, digest, confirmGrants } as const;
}

test('only the 256 most recent replies survive a busy interval', postgresOnly, async t => {
  const { client, actor, process } = await inbox(t);
  await client`
    WITH completed AS (
      INSERT INTO extension_requests (site_id, owner_id, owner_epoch, session_id, command, processed_at)
      SELECT ${actor.siteId}, ${actor.ownerId}, ${actor.epoch}, ${actor.sessionId}, '{}'::jsonb,
        statement_timestamp() - n * interval '1 second'
      FROM generate_series(1, 260) n RETURNING id
    )
    INSERT INTO extension_request_results (request_id, binding, reply)
    SELECT id, repeat('0', 64), '{"status":"rejected","code":"invalid_command"}'::jsonb FROM completed
  `;
  const expected = await client`SELECT id FROM extension_requests ORDER BY processed_at DESC LIMIT 256`;
  assert.equal(await process(), false);
  const kept = await client`
    SELECT id FROM extension_requests r JOIN extension_request_results ON request_id = r.id ORDER BY processed_at DESC
  `;
  assert.deepEqual(kept.map(row => row.id), expected.map(row => row.id));
});

test('an exact retry finds the original operation after the inbox has wrapped', postgresOnly, async t => {
  const { install, send, actor, client, process, login } = await inbox(t);
  const command = confirm(await send(install));
  const result = await send(command);
  assert.equal(result.status, 'queued');
  await client`
    WITH completed AS (
      INSERT INTO extension_requests (site_id, owner_id, owner_epoch, session_id, command, processed_at)
      SELECT ${actor.siteId}, ${actor.ownerId}, ${actor.epoch}, ${actor.sessionId}, '{}'::jsonb, statement_timestamp()
      FROM generate_series(1, 256) RETURNING id
    )
    INSERT INTO extension_request_results (request_id, binding, reply)
    SELECT id, repeat('0', 64), '{"status":"rejected","code":"invalid_command"}'::jsonb FROM completed
  `;
  assert.equal(await process(), false);
  assert.equal((await client`SELECT * FROM extension_request_results WHERE plan_id = ${command.planId}`).length, 0);
  assert.deepEqual(await send(command), result);
  const rejected = { status: 'rejected', code: 'plan_changed' };
  assert.deepEqual(await send(command, await login()), rejected);
  assert.deepEqual(await send({ ...command, confirmGrants: true }), rejected);
  assert.deepEqual(await send({ ...command, generation: randomUUID() }), rejected);
  assert.deepEqual(await send({ ...command, digest: 'c'.repeat(64) }), rejected);
  assert.equal((await client`SELECT id FROM extension_operations WHERE plan_id IS NOT NULL`).length, 1);
});

test('a concurrent retry follows the committed publication across the generation lock', postgresOnly, async t => {
  const { install, send, post, read, process, ctx, db, actor } = await inbox(t);
  const { sql } = await import('drizzle-orm');
  const { createOperatorUpdates } = await import('../scripts/lib/extension-updates.ts');
  const command = confirm(await send(install));
  const result = await send(command);
  assert.ok(result.status === 'queued');
  const service = createOperatorUpdates(ctx, actor);
  const steps = ['queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating',
    'migrated', 'probing', 'verified'] as const;
  for (let i = 1; i < steps.length; i++) {
    await service.advance(result.operationId, steps[i - 1], steps[i], steps[i] === 'backed-up' ? 'b'.repeat(64) : undefined);
  }
  const id = await post(command);
  const { pending } = await db.transaction(async tx => {
    const publisher = createOperatorUpdates(ctx, actor, { tx, resolved() {} });
    await publisher.advance(result.operationId, 'verified', 'published');
    const pending = process();
    const deadline = Date.now() + 5000;
    while (true) {
      const [blocking] = await tx.execute(sql`SELECT 1 FROM pg_locks WHERE NOT granted
        AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`);
      if (blocking) break;
      assert.ok(Date.now() < deadline, 'retry did not wait for publication');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return { pending };
  });
  assert.equal(await pending, true);
  assert.deepEqual(await read(id), result);
});

test('only the exact plan is confirmed, replies bind to a session and expose safe fields', postgresOnly, async t => {
  const f = await inbox(t);
  const { install, post, process, read, send, actor, login, client, status } = f;
  const other = await login();
  await client`INSERT INTO extension_requests (plan_id, actor_id, package_key, version, action)
    VALUES (gen_random_uuid(), 'web', 'module/notes', '1.0.0', 'enable')`;
  assert.equal(await process(), false);
  const id = await post(install);
  assert.equal(await read(id), null);
  assert.ok(await process());
  assert.equal(await read(id, other), null);
  assert.equal(await read(id, { ...actor, epoch: randomUUID() }), null);
  const reply = await read(id);
  assert.ok(reply?.status === 'planned');
  const plan = reply.plan;
  assert.deepEqual(plan.request, install.request);
  assert.deepEqual(plan.newGrants, []);
  assert.equal(plan.changes[0].from, null);
  assert.equal(plan.changes[0].to?.sha256, install.request.sha256);
  assert.equal(plan.changes[0].to?.enabled, false);
  assert.ok(Number.isFinite(Date.parse(plan.expiresAt)));
  const apply = confirm(reply);
  for (const invalid of [{ ...apply, digest: '0'.repeat(64) }, { ...apply, planId: randomUUID() },
    { ...apply, generation: randomUUID() }]) assert.equal((await send(invalid)).status, 'rejected');
  assert.equal((await send(apply, other)).status, 'rejected');
  assert.deepEqual(await send(apply, actor, false), { status: 'rejected', code: 'disabled' });
  assert.equal((await client`SELECT id FROM extension_operations WHERE plan_id IS NOT NULL`).length, 0);
  const ids = await Promise.all([post(apply), post(apply)]);
  assert.deepEqual(await Promise.all([process(), process()]), [true, true]);
  const queued = await read(ids[0]);
  assert.ok(queued?.status === 'queued');
  assert.deepEqual(await read(ids[1]), queued);
  assert.equal((await client`SELECT id FROM extension_operations WHERE plan_id IS NOT NULL`).length, 1);
  const [op] = await client`SELECT * FROM extension_operations WHERE plan_id = ${plan.id}`;
  assert.equal(queued.operationId, op.id);
  const step = await status(op.id);
  assert.deepEqual(step, { id: op.id, stage: 'queued', generation: f.initial, target: op.target_generation,
    action: 'install', key: 'module/notes' });
  assert.equal(await status(randomUUID()), null);
  const wire = JSON.stringify([plan, queued, step]);
  for (const value of [actor.epoch, actor.siteId, actor.sessionId, f.root, f.dir, 'backup', 'actor', 'owner', 'token']) {
    assert.ok(!wire.includes(value));
  }
  assert.equal(await process(), false);
});

test('rejects raw SQL submissions outside the protocol and never executes untrusted fields', postgresOnly, async t => {
  const { install, client, raw, read, post, process, send } = await inbox(t);
  assert.deepEqual(await send(install, undefined, false), { status: 'rejected', code: 'disabled' });
  for (const malformed of [
    { ...install, path: '/private' }, { ...install, request: { ...install.request, grants: ['mail'] } },
    { ...install, request: { ...install.request, sql: 'SELECT 1' } },
    { ...install, request: { ...install.request, url: 'https://example.test' } },
    { ...install, request: { ...install.request, sha256: undefined } },
    { ...install, request: { ...install.request, key: 'module/../other' } },
    { ...install, kind: 'exec' }, { ...install, command: 'anything' },
    { ...install, kind: 'apply', digest: 'a'.repeat(64), planId: randomUUID(), confirmGrants: true },
  ]) {
    await assert.rejects(post(malformed as ExtensionCommand));
    const id = await raw(malformed);
    assert.ok(await process());
    assert.deepEqual(await read(id), { status: 'rejected', code: 'invalid_command' });
  }
  assert.equal((await client`SELECT id FROM extension_update_plans`).length, 0);
});

test('a queued command cannot survive expiry, logout, a generation change or publisher revocation', postgresOnly, async t => {
  const { install, post, process, read, send, actor, client, save, change, login } = await inbox(t);
  for (const who of [{ ...actor, epoch: randomUUID() }, { ...actor, sessionId: randomUUID() },
    { ...actor, ownerId: actor.ownerId + 1 }, { ...actor, siteId: randomUUID() }]) {
    assert.deepEqual(await send(install, who), { status: 'rejected', code: 'forbidden' });
  }
  const stale = await post(install);
  await client`UPDATE extension_requests SET created_at = clock_timestamp() - interval '3 minutes' WHERE id = ${stale}`;
  assert.ok(await process());
  assert.deepEqual(await read(stale), { status: 'rejected', code: 'expired' });
  const apply = confirm(await send(install));
  const revoked = await post(apply);
  await save(true);
  assert.ok(await process());
  assert.deepEqual(await read(revoked), { status: 'rejected', code: 'unavailable' });
  await save();
  const old = await post(apply);
  await client`DELETE FROM sessions WHERE id = ${actor.sessionId}`;
  assert.ok(await process());
  assert.deepEqual(await read(old), { status: 'rejected', code: 'forbidden' });
  const fresh = await login();
  assert.equal((await send(apply, fresh)).status, 'rejected');
  const next = confirm(await send(install, fresh));
  const waiting = await post(next, fresh);
  await change(install.request);
  assert.ok(await process());
  assert.deepEqual(await read(waiting, fresh), { status: 'rejected', code: 'stale_generation' });
  assert.deepEqual(await send(install, fresh), { status: 'rejected', code: 'stale_generation' });
  await client`UPDATE sessions SET created_at = clock_timestamp() - interval '15 minutes'`;
  assert.deepEqual(await send(install, fresh), { status: 'rejected', code: 'forbidden' });
  assert.equal((await client`SELECT id FROM extension_operations WHERE plan_id IS NOT NULL`).length, 0);
});

test('enable and update require actual new grants and an unchanged materialized preview', postgresOnly, async t => {
  const { pkg, client, change, send, add } = await inbox(t);
  const enable = { key: pkg.key, action: 'enable' } as const;
  const first = await change(pkg.install);
  const reply = await send({ kind: 'plan', generation: first, request: enable });
  assert.ok(reply.status === 'planned');
  assert.deepEqual(reply.plan.newGrants, ['mail']);
  assert.deepEqual(await send(confirm(reply)), { status: 'rejected', code: 'grants_required' });
  await client`UPDATE extension_request_results SET reply = jsonb_set(reply, '{plan,newGrants}', '[]')
    WHERE plan_id = ${reply.plan.id}`;
  assert.deepEqual(await send(confirm(reply)), { status: 'rejected', code: 'plan_changed' });
  const generation = await change(enable);
  const next = await add({ name: 'notes', version: '1.1.0', capabilities: ['mail', 'media'] }, app);
  const update = await send({ kind: 'plan', generation, request: { ...next.install, action: 'update' } });
  assert.ok(update.status === 'planned');
  assert.deepEqual(update.plan.newGrants, ['media']);
  assert.equal(update.plan.changes[0].from?.version, '1.0.0');
  assert.equal(update.plan.changes[0].to?.version, '1.1.0');
  assert.deepEqual(await send(confirm(update)), { status: 'rejected', code: 'grants_required' });
  assert.equal((await send(confirm(update, true))).status, 'queued');
});

test('a lost reply rolls back apply, a committed plan recovers its operation and pruning preserves history', postgresOnly, async t => {
  const { client, send, post, read, process, install, status, actor, ctx } = await inbox(t);
  const expired = confirm(await send(install));
  await client`UPDATE extension_update_plans SET expires_at = clock_timestamp() - interval '1 minute'`;
  assert.deepEqual(await send(expired), { status: 'rejected', code: 'expired' });
  const recent = confirm(await send(install));
  const id = await post(recent);
  await client`ALTER TABLE extension_request_results ADD CONSTRAINT simulate_failure CHECK (reply ->> 'status' <> 'queued')`;
  await assert.rejects(process());
  assert.equal(await read(id), null);
  assert.equal((await client`SELECT id FROM extension_operations WHERE plan_id IS NOT NULL`).length, 0);
  await client`ALTER TABLE extension_request_results DROP CONSTRAINT simulate_failure`;
  const { createOperatorUpdates } = await import('../scripts/lib/extension-updates.ts');
  const service = createOperatorUpdates(ctx, actor);
  const operationId = await service.applyUpdate(recent.planId, recent.generation);
  const stages = ['queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating',
    'migrated', 'probing', 'verified', 'published', 'ready'] as const;
  for (let i = 1; i < stages.length; i++) {
    await service.advance(operationId, stages[i - 1], stages[i], stages[i] === 'backed-up' ? 'b'.repeat(64) : undefined);
  }
  assert.ok(await process());
  assert.deepEqual(await read(id), { status: 'queued', operationId });
  await client`UPDATE extension_update_plans SET expires_at = clock_timestamp() - interval '1 minute'`;
  await client`UPDATE extension_requests SET processed_at = clock_timestamp() - interval '16 minutes'`;
  assert.equal(await process(), false);
  assert.equal(await read(id), null);
  assert.equal((await client`SELECT id FROM extension_requests`).length, 0);
  assert.equal((await client`SELECT request_id FROM extension_request_results`).length, 0);
  assert.deepEqual((await client`SELECT id FROM extension_update_plans`).map(row => row.id), [recent.planId]);
  const ready = await status(operationId);
  assert.equal(ready?.stage, 'ready');
  assert.ok(!JSON.stringify(ready).includes('b'.repeat(64)));
});

test('a preview lists migration and task IDs without paths or service code', postgresOnly, async t => {
  const { add, change, send, client } = await inbox(t);
  const key = 'module/jobs';
  const pkg = await add({
    name: 'jobs', version: '1.0.0', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    migrations: [{ id: 'jobs-0000-records', path: 'migrations/0000_records.sql' }],
    backfills: [{ id: 'jobs-fill', version: 2 }],
  }, {
    ...app, 'service/index.js': 'throw Error("unexpected import")',
    'migrations/0000_records.sql': 'CREATE TABLE job_records (id integer PRIMARY KEY);',
  }, {
    sql: true, service: true, data: { key, tables: ['job_records'], retention: [] },
    media: { formatVersion: 1, packageKey: key, sources: [] },
  });
  const generation = await change(pkg.install);
  const reply = await send({ kind: 'plan', generation, request: { action: 'enable', key } });
  assert.ok(reply.status === 'planned');
  assert.deepEqual(reply.plan.pending, [{ key, id: 'jobs-0000-records' }]);
  assert.deepEqual(reply.plan.tasks, [{ key, id: 'jobs-fill', version: 2 }]);
  assert.deepEqual(reply.plan.newGrants, ['database']);
  assert.doesNotMatch(JSON.stringify(reply), /migrations\/|service\/|unexpected import|job_records/);
  assert.equal((await client`SELECT to_regclass('job_records') AS relation`)[0].relation, null);
});

test('purge preview includes table counts, never private content, and expires on a same-count change', postgresOnly, async t => {
  const { db, pkg, change, send, client } = await inbox(t);
  const { registerDataPolicy } = await import('@zveno/extension-runtime');
  const generation = await change(pkg.install);
  await client`CREATE TABLE notes (id integer PRIMARY KEY, detail text)`;
  await client`INSERT INTO notes VALUES (1, 'private-message')`;
  const { key } = pkg;
  await db.transaction(tx => registerDataPolicy(tx, key, pkg.sha256, { key, tables: ['notes'], retention: [] }));
  const reply = await send({ kind: 'plan', generation, request: { action: 'purge', key } });
  assert.ok(reply.status === 'planned');
  assert.deepEqual(reply.plan.purge, { tables: [{ name: 'notes', count: 1 }] });
  assert.doesNotMatch(JSON.stringify(reply), /private-message|confirmation/);
  await client`UPDATE notes SET detail = 'changed'`;
  assert.equal((await send(confirm(reply))).status, 'rejected');
  assert.equal((await client`SELECT detail FROM notes`)[0].detail, 'changed');
});
