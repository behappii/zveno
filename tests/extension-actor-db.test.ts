import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import {
  assertExtensionActor, resolveExtensionActor, type ExtensionActor,
} from '../packages/kernel/src/auth/extension-actor.ts';
import { hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { postgresOnly, updateFixture } from './helpers/extension-update.ts';

async function fixture(t: test.TestContext) {
  const { db, client, owner } = await updateFixture(t);
  const tokenHash = hashSessionToken(randomUUID());
  const [{ id: sessionId }] = await client`
    INSERT INTO sessions (user_id, token_hash, role_at_login, owner_epoch, expires_at)
    VALUES (${owner.ownerId}, ${tokenHash}, 'admin', ${owner.epoch}, clock_timestamp() + interval '1 day')
    RETURNING id
  `;
  const actor: ExtensionActor = { ...owner, sessionId };
  const check = (expected = actor) => db.transaction(tx => assertExtensionActor(tx, expected));
  const resolve = () => resolveExtensionActor(db, owner.ownerId, tokenHash);
  return { db, client, actor, tokenHash, check, resolve };
}

function denied(error: unknown) {
  return error instanceof Error && error.message === 'Extension actor authorization expired'
    && error.cause === undefined && Object.keys(error).length === 0;
}

test('the web lookup is read-only and binds just the current owner and session', postgresOnly, async t => {
  const { db, client, actor, tokenHash, check } = await fixture(t);
  const result = await db.transaction(tx => resolveExtensionActor(tx, actor.ownerId, tokenHash),
    { accessMode: 'read only' });
  assert.deepEqual(result, actor);
  await db.transaction(async tx => {
    await assertExtensionActor(tx, result);
    await assert.rejects(client`SELECT id FROM sessions WHERE id = ${actor.sessionId} FOR NO KEY UPDATE NOWAIT`,
      { code: '55P03' });
    await assert.rejects(client`SELECT id FROM sessions WHERE id = ${actor.sessionId} FOR UPDATE NOWAIT`,
      { code: '55P03' });
  });
  const [{ id: other }] = await client`INSERT INTO users (email) VALUES ('other@example.test') RETURNING id`;
  await assert.rejects(resolveExtensionActor(db, other, tokenHash), denied);
  await assert.rejects(resolveExtensionActor(db, actor.ownerId, actor.sessionId), denied);
  for (const mismatch of [
    { siteId: randomUUID() }, { ownerId: other }, { epoch: randomUUID() }, { sessionId: randomUUID() },
    { sessionId: 'invalid' },
  ]) await assert.rejects(check({ ...actor, ...mismatch }), denied);
  await assert.rejects(db.transaction(tx => assertExtensionActor(tx, actor), { isolationLevel: 'repeatable read' }), denied);
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM sessions`);
    await client`DELETE FROM sessions WHERE id = ${actor.sessionId}`;
    await assert.rejects(resolveExtensionActor(tx, actor.ownerId, tokenHash), denied);
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
});

test('both checks reject stale or unbound logins and hide query parameters on failure', postgresOnly, async t => {
  const { db, client, actor, tokenHash, check, resolve } = await fixture(t);
  const [{ id: other }] = await client`INSERT INTO users (email) VALUES ('other@example.test') RETURNING id`;
  for (const change of [
    sql`role_at_login = NULL`, sql`role_at_login = 'editor'`, sql`user_id = ${other}`,
    sql`owner_epoch = NULL`, sql`owner_epoch = gen_random_uuid()`,
    sql`created_at = clock_timestamp() - interval '15 minutes'`,
    sql`created_at = clock_timestamp() + interval '1 minute'`, sql`expires_at = clock_timestamp()`,
  ]) {
    await db.execute(sql`
      UPDATE sessions SET user_id = ${actor.ownerId}, owner_epoch = ${actor.epoch}, role_at_login = 'admin',
        created_at = clock_timestamp(), expires_at = clock_timestamp() + interval '1 day'
    `);
    await db.execute(sql`UPDATE sessions SET ${change}`);
    await assert.rejects(resolve(), denied);
    await assert.rejects(check(), denied);
  }
  await assert.rejects(resolveExtensionActor(db, actor.ownerId, tokenHash + '\0'), denied);
});

for (const race of ['logout', 'expiry']) {
  test(`operator waits for the session lock and observes ${race} before authorizing`, postgresOnly, async t => {
    const { client, actor, check, resolve } = await fixture(t);
    if (race === 'expiry') {
      await client`UPDATE sessions SET expires_at = clock_timestamp() + interval '1 second'`;
    }
    const { pending } = await client.begin(async writer => {
      if (race === 'logout') {
        await writer`DELETE FROM sessions WHERE id = ${actor.sessionId}`;
      } else {
        await writer`SELECT id FROM sessions WHERE id = ${actor.sessionId} FOR UPDATE`;
      }
      const pending = check().then(() => false, denied);
      const deadline = Date.now() + 3000;
      while (true) {
        const [blocked] = await writer`
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        `;
        if (blocked) break;
        assert.ok(Date.now() < deadline, 'operator did not wait for the other transaction');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      if (race === 'expiry') {
        // The row stays unchanged. Only the PostgreSQL clock advances while the operator waits.
        const [fresh] = await writer`
          SELECT pg_sleep(extract(epoch FROM expires_at - clock_timestamp()))
          FROM sessions WHERE expires_at > clock_timestamp()
        `;
        assert.ok(fresh, 'the session must still be valid when the operator starts waiting');
      }
      return { pending };
    });
    assert.equal(await pending, true);
    await assert.rejects(resolve(), denied);
  });
}
