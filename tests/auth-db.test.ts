import assert from 'node:assert/strict';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { sessions, users, type Database } from '../packages/db/src/index.ts';
import { coreMigrations } from '../packages/db/src/core-migrations.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import {
  createUser,
  normalizeEmail,
  setUserPassword,
  setUserRole,
} from '../packages/db/src/users.ts';
import { seedUsers } from '../scripts/lib/seed-users.ts';
import { PostgresAuthStore } from '../packages/kernel/src/auth/store-postgres.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { siteConfig } from '../site.config.ts';
import { testDatabase, testSchema } from './helpers/database.ts';

const postgresOnly = { skip: process.env.TEST_AUTH_DB !== '1' };
const email = 'session@example.test';
const password = 'test-session-password';

async function authApp(t: test.TestContext, db: Database, now?: () => Date) {
  const store = new PostgresAuthStore(db);
  const { app } = await createApp({ ...siteConfig, modules: [] }, {
    authStore: store, now, logger: false, adminDir: null,
    database: { db, close: async () => {} },
  });
  t.after(() => app.close());
  const login = () => app.inject({
    method: 'POST', url: '/api/auth/login', headers: { origin: 'http://127.0.0.1:3000' },
    payload: { email, password },
  });
  const inspect = (token: string) => app.inject({ url: '/api/auth/session', cookies: { zveno_session: token } });
  return { store, login, inspect };
}

test('normalizes email without a database', () => {
  assert.equal(normalizeEmail('  Admin@Zveno.Local '), 'admin@zveno.local');
});

for (const field of ['role', 'password'] as const) {
  const change = (db: Database) => field === 'role'
    ? setUserRole(db, email, 'admin')
    : setUserPassword(db, email, 'replacement-hash');

  test(`a failed revocation rolls back the ${field} change`, postgresOnly, async (t) => {
    const db = await testDatabase(t);
    const { store, login, inspect } = await authApp(t, db);
    await createUser(db, { email, role: 'author', passwordHash: await hashPassword(password) });
    const original = await store.findUserByEmail(email);
    const token = (await login()).cookies[0].value;
    await db.execute(sql`
      CREATE FUNCTION fail_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'revocation failed'; END $$;
      CREATE TRIGGER fail_revocation AFTER DELETE ON sessions
        FOR EACH ROW EXECUTE FUNCTION fail_revocation();
    `);
    await assert.rejects(() => change(db), (error: Error) =>
      error.cause instanceof Error && error.cause.message === 'revocation failed');
    assert.deepEqual(await store.findUserByEmail(email), original);
    assert.equal((await inspect(token)).statusCode, 200);
  });

  test(`a ${field} change after password verification aborts login`, postgresOnly, async (t) => {
    const db = await testDatabase(t);
    const { store, login } = await authApp(t, db);
    await createUser(db, { email, role: 'author', passwordHash: await hashPassword(password) });
    const insert = store.createSession.bind(store);
    store.createSession = async (...args) => {
      await change(db);
      return insert(...args);
    };
    const response = await login();
    assert.equal(response.statusCode, 401);
    assert.equal(response.cookies.length, 0);
    assert.deepEqual(await db.select().from(sessions), []);
  });
}

test('a concurrent password reset waits for an in-flight session and revokes it', postgresOnly, async (t) => {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  const store = new PostgresAuthStore(db);
  const { id } = await createUser(db, { email, role: 'editor', passwordHash: 'first' });
  const verified = (await store.findUserById(id))!;
  const session = { tokenHash: 'pending', createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000) };
  let login: Promise<boolean> | undefined;
  let reset: Promise<boolean> | undefined;
  await db.transaction(async (tx) => {
    // Pause just the INSERT. A login that already checked the password must hold the user lock.
    await tx.execute(sql`LOCK TABLE sessions IN SHARE MODE`);
    const [writer] = await tx.execute(sql`SELECT pg_backend_pid() AS pid`);
    login = store.createSession(session, verified);
    const end = Date.now() + 2000;
    do {
      const [row] = await client`
        SELECT pid FROM pg_stat_activity WHERE ${Number(writer.pid)}::int = ANY(pg_blocking_pids(pid))
      `;
      if (row) {
        await assert.rejects(client`SELECT id FROM users WHERE id = ${id} FOR UPDATE NOWAIT`, { code: '55P03' });
        reset = setUserPassword(db, email, 'next');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < end);
    assert.fail('session insert did not wait for the test lock');
  });
  assert.equal(await login, true);
  assert.equal(await reset, true);
  assert.equal(await store.findSession(session.tokenHash), null);
});

test('role changes revoke all sessions even if the old role is restored', postgresOnly, async (t) => {
  const db = await testDatabase(t);
  const { login, inspect } = await authApp(t, db);
  await createUser(db, { email, role: 'author', passwordHash: await hashPassword(password) });
  const first = (await login()).cookies[0].value;
  const second = (await login()).cookies[0].value;
  assert.equal(await setUserRole(db, email, 'author'), true);
  assert.equal((await inspect(first)).statusCode, 200);
  assert.equal(await setUserRole(db, 'missing@example.test', 'editor'), false);
  await setUserRole(db, email, 'admin');
  assert.equal((await inspect(first)).statusCode, 401);
  const promoted = await login();
  assert.equal(promoted.json().user.role, 'admin');
  await setUserRole(db, email, 'author');
  assert.equal((await inspect(second)).statusCode, 401);
  assert.equal((await inspect(promoted.cookies[0].value)).statusCode, 401);
  assert.deepEqual(await db.select().from(sessions), []);
});

test('core upgrade preserves the user but rejects legacy sessions without a role', postgresOnly, async (t) => {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations.filter(({ id }) => id < 'core-0006'), url);
  const db = connect();
  const { id } = await createUser(db, { email, role: 'author', passwordHash: await hashPassword(password) });
  await client`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${id}, ${hashSessionToken('legacy')}, now() + interval '1 day')
  `;
  await runMigrations(coreMigrations, url);
  await runMigrations(coreMigrations, url);
  const { login, inspect } = await authApp(t, db);
  assert.equal((await inspect('legacy')).statusCode, 401);
  const fresh = await login();
  assert.equal(fresh.json().user.id, id);
  assert.equal((await inspect(fresh.cookies[0].value)).statusCode, 200);
  // Even a direct role edit must not elevate the original session.
  await db.update(users).set({ role: 'admin' }).where(eq(users.id, id));
  assert.equal((await inspect(fresh.cookies[0].value)).statusCode, 401);
});

test('absolute session expiry also applies to rows with a later idle deadline', postgresOnly, async (t) => {
  const db = await testDatabase(t);
  const start = Date.parse('2026-10-13T10:00:00Z');
  const deadline = start + 30 * 24 * 60 * 60 * 1000;
  let now = start;
  const { login, store, inspect } = await authApp(t, db, () => new Date(now));
  await createUser(db, { email, role: 'author', passwordHash: await hashPassword(password) });
  const token = (await login()).cookies[0].value;
  await db.update(sessions).set({ expiresAt: new Date(deadline + 60_000) });
  now = deadline - 1;
  assert.equal((await inspect(token)).statusCode, 200);
  now = deadline;
  assert.equal((await inspect(token)).statusCode, 401);
  await store.deleteExpiredSessions(new Date(now));
  assert.deepEqual(await db.select().from(sessions), []);
});

test('Postgres auth store: users, sessions, failures, role constraint', {
  skip: process.env.TEST_AUTH_DB !== '1',
}, async (t) => {
  const db = await testDatabase(t);
  const store = new PostgresAuthStore(db);
  const email = `auth-test-${Date.now()}@zveno.local`;
  const ip = `test-${Date.now()}`;
  const { id } = await createUser(db, { email, role: 'author', passwordHash: 'hash-1' });
  await assert.rejects(() => createUser(db, { email, role: 'author', passwordHash: null }), /уже есть/);
  assert.deepEqual(await store.findUserByEmail(email), { id, email, passwordHash: 'hash-1', role: 'author' });
  assert.equal((await store.findUserById(id))?.email, email);

  assert.equal(await setUserRole(db, email, 'editor'), true);
  assert.equal((await store.findUserById(id))?.role, 'editor');
  await assert.rejects(() => db.update(users).set({ role: 'root' }).where(eq(users.id, id)));

  const expiresAt = new Date(Date.now() + 60_000);
  const verified = (await store.findUserById(id))!;
  await store.createSession({ tokenHash: `hash-${ip}`, createdAt: new Date(), expiresAt }, verified);
  assert.equal((await store.findSession(`hash-${ip}`))?.user.id, id);
  const later = new Date(Date.now() + 120_000);
  await store.extendSession(`hash-${ip}`, later);
  assert.equal((await store.findSession(`hash-${ip}`))?.expiresAt.getTime(), later.getTime());

  assert.equal(await setUserPassword(db, email, 'hash-2'), true);
  assert.equal(await store.findSession(`hash-${ip}`), null, 'смена пароля удаляет сессии');
  assert.equal(await setUserPassword(db, 'missing@zveno.local', 'x'), false);

  const now = new Date();
  await store.recordFailure(email, ip, new Date(now.getTime() - 2000));
  await store.recordFailure(email, ip, now);
  await store.recordFailure('other@zveno.local', ip, now);
  const since = new Date(now.getTime() - 60_000);
  const pair = await store.countFailures({ email, ip, since });
  assert.equal(pair.count, 2);
  assert.equal(pair.oldest?.getTime(), now.getTime() - 2000);
  assert.equal((await store.countFailures({ ip, since })).count, 3);
  await store.clearFailures(email, ip);
  assert.equal((await store.countFailures({ ip, since })).count, 1);
  await store.deleteFailuresBefore(new Date(now.getTime() + 1000));
  assert.equal((await store.countFailures({ ip, since })).count, 0);
});

test('seedUsers keeps existing passwords and sessions', {
  skip: process.env.TEST_AUTH_DB !== '1',
}, async (t) => {
  const db = await testDatabase(t);
  const store = new PostgresAuthStore(db);
  const email = `seed-test-${Date.now()}@zveno.local`;
  const list = [{ email, role: 'editor' as const }];
  const password = 'seed-test-password-1';
  assert.equal((await seedUsers(db, list, null)).created, 1);
  assert.equal((await store.findUserByEmail(email))?.passwordHash, null);

  assert.equal((await seedUsers(db, list, password)).passwordSet, 1);
  const first = (await store.findUserByEmail(email))!;
  assert.ok(first.passwordHash);
  await store.createSession({
    createdAt: new Date(),
    tokenHash: `seed-${email}`,
    expiresAt: new Date(Date.now() + 60_000),
  }, first);

  await seedUsers(db, list, null);
  assert.equal((await store.findUserByEmail(email))?.passwordHash, first.passwordHash);
  assert.ok(await store.findSession(`seed-${email}`));

  assert.equal((await seedUsers(db, list, password)).unchanged, 1);
  assert.equal((await store.findUserByEmail(email))?.passwordHash, first.passwordHash);
  assert.ok(await store.findSession(`seed-${email}`), 'тот же пароль не завершает сессию');

  await setUserRole(db, email, 'author');
  assert.equal((await seedUsers(db, list, 'seed-test-password-2')).passwordSet, 1);
  const changed = (await store.findUserByEmail(email))!;
  assert.notEqual(changed.passwordHash, first.passwordHash);
  assert.equal(changed.role, 'editor', 'роль восстановлена');
  assert.equal(await store.findSession(`seed-${email}`), null, 'новый пароль завершает сессии');
});
