import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { createDb, createUser, setUserRole, type Database } from '../packages/db/src/index.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { assignSiteOwner, assertSiteOwner, readSiteOwner } from '../packages/kernel/src/auth/owner.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { PermissionRegistry } from '../packages/kernel/src/auth/permissions.ts';
import { hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { PostgresAuthStore } from '../packages/kernel/src/auth/store-postgres.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { siteConfig } from '../site.config.ts';
import { testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };
const ownerPermissions = ['extensions.install', 'extensions.manage', 'extensions.purge'];

async function fixture(t: test.TestContext) {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  const store = new PostgresAuthStore(db);
  const add = async (email: string, role: 'editor' | 'admin' = 'admin', passwordHash: string | null = null) =>
    (await createUser(db, { email, role, passwordHash })).id;
  return { db, client, store, add, url };
}

const session = (tokenHash: string) => ({
  tokenHash, createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000),
});

async function auth(t: test.TestContext, db: Database) {
  const { app } = await createApp({ ...siteConfig, modules: [] }, {
    database: { db, close: async () => {} }, logger: false, adminDir: null,
  });
  t.after(() => app.close());
  const login = async (email: string) => {
    const response = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin: 'http://127.0.0.1:3000' },
      payload: { email, password: 'owner-test-password' },
    });
    assert.equal(response.statusCode, 200);
    return { token: response.cookies[0].value, user: response.json().user };
  };
  const inspect = (token: string) => app.inject({ url: '/api/auth/session', cookies: { zveno_session: token } });
  return { login, inspect };
}

test('extension mutation permissions are reserved and never inherited from a role', postgresOnly, () => {
  const permissions = new PermissionRegistry([]);
  assert.equal(permissions.allows('admin', 'extensions.read'), true);
  assert.equal(permissions.allows('editor', 'extensions.read'), false);
  for (const name of ownerPermissions) {
    assert.equal(permissions.has(name), true);
    assert.equal(permissions.allows('admin', name, new Date()), false);
    assert.throws(() => new PermissionRegistry([{
      name: 'clash', version: '0.1.0', permissions: [{ name, minRole: 'author' }],
    }]), /Duplicate permission/);
  }
});

test('upgrading a single-admin site preserves ordinary sessions without granting ownership', postgresOnly, async t => {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations.filter(({ id }) => id < 'core-0009'), url);
  const [{ id }] = await client`INSERT INTO users (email, role) VALUES ('admin@example.test', 'admin') RETURNING id`;
  await client`
    INSERT INTO sessions (user_id, token_hash, role_at_login, expires_at)
    VALUES (${id}, 'legacy', 'admin', now() + interval '1 hour')
  `;
  await runMigrations(coreMigrations, url);
  const [site] = await client`SELECT site_id, owner_id, epoch FROM extension_site`;
  assert.ok(site.site_id && site.epoch);
  assert.equal(site.owner_id, null);
  await runMigrations(coreMigrations, url);
  assert.deepEqual((await client`SELECT site_id, owner_id, epoch FROM extension_site`)[0], site);
  await assert.rejects(client`UPDATE extension_site SET site_id = gen_random_uuid()`, /Immutable site identity/);
  await assert.rejects(client`DELETE FROM extension_site`, /Immutable site identity/);
  await assert.rejects(client`TRUNCATE extension_site`, /Immutable site identity/);
  const store = new PostgresAuthStore(connect());
  assert.equal((await store.findSession('legacy'))?.user.id, id);
});

test('ownership requires the expected site, epoch, valid actor and existing admin, and shares the transaction', postgresOnly, async t => {
  const { db, add, client } = await fixture(t);
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  const ownerId = await add('admin@example.test');
  const editor = await add('editor@example.test', 'editor');
  const change = { siteId, expectedEpoch, ownerId, actorId: 'operator-1' };
  for (const invalid of [
    { siteId: randomUUID() }, { expectedEpoch: randomUUID() }, { ownerId: editor }, { ownerId: 99 },
    { ownerId: 0 }, { actorId: 'system:revoked' }, { actorId: 'postgres://not-a-label' }, { actorId: 'actor\n' },
  ]) await assert.rejects(() => assignSiteOwner(db, { ...change, ...invalid }));
  await assert.rejects(db.transaction(async tx => {
    const assigned = await assignSiteOwner(tx, change);
    assert.deepEqual(assigned, await readSiteOwner(tx));
    await assertSiteOwner(tx, { siteId, epoch: assigned.epoch, ownerId });
    throw new Error('cancel assignment');
  }), /cancel assignment/);
  assert.deepEqual(await readSiteOwner(db), { siteId, epoch: expectedEpoch, ownerId: null });
  assert.equal((await client`SELECT * FROM extension_owner_log`).length, 0);

  const competing = await Promise.allSettled([assignSiteOwner(db, change), assignSiteOwner(db, change)]);
  assert.equal(competing.filter(result => result.status === 'fulfilled').length, 1);
  const assigned = await readSiteOwner(db);
  assert.equal(assigned.ownerId, ownerId);
  assert.notEqual(assigned.epoch, expectedEpoch);
  const proof = { siteId, ownerId, epoch: assigned.epoch };
  await db.transaction(async tx => {
    await assertSiteOwner(tx, proof);
    await assert.rejects(client`SELECT id FROM users WHERE id = ${ownerId} FOR UPDATE NOWAIT`, { code: '55P03' });
    await assert.rejects(client`SELECT * FROM extension_site FOR UPDATE NOWAIT`, { code: '55P03' });
  });
  for (const invalid of [{ siteId: randomUUID() }, { epoch: expectedEpoch }, { ownerId: editor }]) {
    await assert.rejects(db.transaction(tx => assertSiteOwner(tx, { ...proof, ...invalid })));
  }
  const revoked = await assignSiteOwner(db, { ...change, ownerId: null, expectedEpoch: assigned.epoch });
  assert.equal(revoked.ownerId, null);
  assert.notEqual(revoked.epoch, assigned.epoch);
  await assert.rejects(db.transaction(tx => assertSiteOwner(tx, proof)));
  const log = await client`
    SELECT previous_owner_id, owner_id, actor_id, epoch FROM extension_owner_log ORDER BY id
  `;
  assert.deepEqual([...log], [
    { previous_owner_id: null, owner_id: ownerId, actor_id: change.actorId, epoch: assigned.epoch },
    { previous_owner_id: ownerId, owner_id: null, actor_id: change.actorId, epoch: revoked.epoch },
  ]);
});

test('owner permissions need a fresh login and the same session epoch on every request', postgresOnly, async t => {
  const { db, add, store, client } = await fixture(t);
  const { login, inspect } = await auth(t, db);
  const hash = await hashPassword('owner-test-password');
  const first = await add('first@example.test', 'admin', hash);
  const next = await add('next@example.test', 'admin', hash);
  const other = await add('other@example.test');
  const { siteId, epoch } = await readSiteOwner(db);
  const assign = (ownerId: number, expectedEpoch: string) =>
    assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'operator' });
  const old = await login('first@example.test');
  assert.deepEqual(old.user.permissions.filter((p: string) => p.startsWith('extensions.')), ['extensions.read']);
  const verified = (await store.findUserById(first))!;
  const before = await login('next@example.test');
  await store.createSession(session('other'), (await store.findUserById(other))!);
  const assigned = await assign(first, epoch);
  assert.equal((await inspect(old.token)).statusCode, 401);
  assert.equal(await store.createSession(session('in-flight'), verified), false);
  const active = await login('first@example.test');
  assert.ok(ownerPermissions.every(name => active.user.permissions.includes(name)));
  assert.ok(!('ownerEpoch' in active.user));
  assert.deepEqual((await inspect(active.token)).json().user, active.user);
  assert.equal((await inspect(before.token)).statusCode, 200);
  await client`UPDATE sessions SET owner_epoch = ${assigned.epoch} WHERE token_hash = 'other'`;
  assert.equal(await store.findSession('other'), null, 'the epoch alone is not proof of identity');
  await client`UPDATE sessions SET owner_epoch = NULL WHERE token_hash = 'other'`;
  const tokenHash = hashSessionToken(active.token);
  for (const stale of [epoch, null]) {
    await client`UPDATE sessions SET owner_epoch = ${stale} WHERE token_hash = ${tokenHash}`;
    assert.equal((await inspect(active.token)).statusCode, 401);
  }
  await client`UPDATE sessions SET owner_epoch = ${assigned.epoch} WHERE token_hash = ${tokenHash}`;
  const switched = await assign(next, assigned.epoch);
  assert.equal((await inspect(active.token)).statusCode, 401);
  assert.equal((await inspect(before.token)).statusCode, 401);
  const fresh = await login('next@example.test');
  const pending = (await store.findUserById(next))!;
  const regranted = await assign(next, switched.epoch);
  assert.notEqual(regranted.epoch, switched.epoch);
  assert.equal((await inspect(fresh.token)).statusCode, 401);
  assert.equal(await store.createSession(session('before-regrant'), pending), false);
  assert.deepEqual([...(await client`SELECT token_hash FROM sessions`)], [{ token_hash: 'other' }]);
  assert.equal((await store.findSession('other'))?.user.id, other);
});

test('role changes and account removal revoke ownership even when the previous role or ID returns', postgresOnly, async t => {
  const { db, add, client, store } = await fixture(t);
  const email = 'admin@example.test';
  const ownerId = await add(email);
  const { siteId } = await readSiteOwner(db);
  for (const action of ['cli', 'sql', 'delete']) {
    const { epoch } = await assignSiteOwner(db, {
      siteId, ownerId, expectedEpoch: (await readSiteOwner(db)).epoch, actorId: 'operator',
    });
    assert.ok(await store.createSession(session(action), (await store.findUserById(ownerId))!));
    if (action === 'cli') {
      await setUserRole(db, email, 'editor');
      await setUserRole(db, email, 'admin');
    } else if (action === 'sql') {
      await client`UPDATE users SET role = 'editor' WHERE id = ${ownerId}`;
      await client`UPDATE users SET role = 'admin' WHERE id = ${ownerId}`;
    } else {
      await client`DELETE FROM users WHERE id = ${ownerId}`;
      await client`INSERT INTO users (id, email, role) VALUES (${ownerId}, ${email}, 'admin')`;
    }
    const revoked = await readSiteOwner(db);
    assert.equal(revoked.ownerId, null);
    assert.notEqual(revoked.epoch, epoch);
    assert.equal(await store.findSession(action), null);
    await assert.rejects(db.transaction(tx => assertSiteOwner(tx, { siteId, ownerId, epoch })));
    const [log] = await client`SELECT actor_id FROM extension_owner_log WHERE epoch = ${revoked.epoch}`;
    assert.equal(log.actor_id, 'system:revoked');
  }
});

async function repeatableReadDb(t: test.TestContext, url: string) {
  const target = new URL(url);
  target.searchParams.set('default_transaction_isolation', 'repeatable read');
  const connection = createDb(target.href);
  t.after(() => connection.close());
  const [level] = await connection.db.execute(sql`SHOW default_transaction_isolation`);
  assert.equal(level.default_transaction_isolation, 'repeatable read');
  return connection.db;
}

test('a blocked login sees the committed assignment even if the default isolation is repeatable read', postgresOnly, async t => {
  const { db, add, client, url } = await fixture(t);
  const store = new PostgresAuthStore(await repeatableReadDb(t, url));
  const ownerId = await add('admin@example.test');
  const verified = (await store.findUserById(ownerId))!;
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  let login: Promise<boolean> | undefined;
  await db.transaction(async tx => {
    const [writer] = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    await assignSiteOwner(tx, { siteId, ownerId, expectedEpoch, actorId: 'operator' });
    login = store.createSession(session('blocked'), verified);
    const deadline = Date.now() + 3000;
    do {
      const [waiting] = await client`
        SELECT pid FROM pg_stat_activity WHERE ${writer.pid}::int = ANY(pg_blocking_pids(pid))
      `;
      if (waiting) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    assert.fail('a concurrent login must wait for the ownership change');
  });
  assert.equal(await login, false);
  assert.equal((await client`SELECT * FROM sessions`).length, 0);
});

test('assignment cannot use a snapshot older than a newly issued session', postgresOnly, async t => {
  const { url, add, client, store } = await fixture(t);
  const db = await repeatableReadDb(t, url);
  const ownerId = await add('admin@example.test');
  const verified = (await store.findUserById(ownerId))!;
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  const change = { siteId, ownerId, expectedEpoch, actorId: 'operator' };
  await assert.rejects(db.transaction(async tx => {
    await readSiteOwner(tx);
    assert.ok(await store.createSession(session('later'), verified));
    await assignSiteOwner(tx, change);
  }), /READ COMMITTED/);
  assert.equal((await readSiteOwner(db)).ownerId, null);
  assert.ok(await store.findSession('later'));
  await assignSiteOwner(db, change);
  assert.equal((await client`SELECT * FROM sessions`).length, 0);
});

test('an audit failure rolls back the change and all session revocations', postgresOnly, async t => {
  const { db, add, client, store } = await fixture(t);
  const ownerId = await add('admin@example.test');
  const other = await add('other@example.test');
  const original = await readSiteOwner(db);
  const assigned = await assignSiteOwner(db, {
    siteId: original.siteId, ownerId, expectedEpoch: original.epoch, actorId: 'operator',
  });
  await store.createSession(session('old'), (await store.findUserById(ownerId))!);
  await store.createSession(session('new'), (await store.findUserById(other))!);
  await client`ALTER TABLE extension_owner_log ADD CHECK (actor_id <> 'blocked')`;
  await assert.rejects(() => assignSiteOwner(db, {
    siteId: original.siteId, ownerId: other, expectedEpoch: assigned.epoch, actorId: 'blocked',
  }), (error: Error) => error.cause instanceof Error && error.cause.message.includes('extension_owner_log'));
  assert.deepEqual(await readSiteOwner(db), assigned);
  assert.equal((await store.findSession('old'))?.user.id, ownerId);
  assert.equal((await store.findSession('new'))?.user.id, other);
});
