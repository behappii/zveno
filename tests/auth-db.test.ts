import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { createDb, sessions, users } from '../packages/db/src/index.ts';
import {
  createUser,
  findUserByEmail,
  normalizeEmail,
  setUserPassword,
  setUserRole,
} from '../packages/db/src/users.ts';
import { seedUsers } from '../scripts/lib/seed-users.ts';
import { PostgresAuthStore } from '../packages/kernel/src/auth/store-postgres.ts';

test('normalizes email without a database', () => {
  assert.equal(normalizeEmail('  Admin@Zveno.Local '), 'admin@zveno.local');
});

test('Postgres auth store: users, sessions, failures, role constraint', {
  skip: process.env.TEST_AUTH_DB !== '1',
}, async () => {
  const connection = createDb();
  const { db } = connection;
  const store = new PostgresAuthStore(db);
  const email = `auth-test-${Date.now()}@zveno.local`;
  const ip = `test-${Date.now()}`;
  try {
    const { id } = await createUser(db, { email, role: 'author', passwordHash: 'hash-1' });
    await assert.rejects(() => createUser(db, { email, role: 'author', passwordHash: null }), /уже есть/);
    assert.deepEqual(await store.findUserByEmail(email), { id, email, passwordHash: 'hash-1', role: 'author' });
    assert.equal((await store.findUserById(id))?.email, email);

    assert.equal(await setUserRole(db, email, 'editor'), true);
    assert.equal((await store.findUserById(id))?.role, 'editor');
    await assert.rejects(() => db.update(users).set({ role: 'root' }).where(eq(users.id, id)));

    const expiresAt = new Date(Date.now() + 60_000);
    await store.createSession({ userId: id, tokenHash: `hash-${ip}`, expiresAt });
    assert.equal((await store.findSession(`hash-${ip}`))?.userId, id);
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
  } finally {
    await db.delete(users).where(eq(users.email, email));
    await connection.close();
  }
});

test('seedUsers keeps existing passwords and sessions', {
  skip: process.env.TEST_AUTH_DB !== '1',
}, async () => {
  const connection = createDb();
  const { db } = connection;
  const store = new PostgresAuthStore(db);
  const email = `seed-test-${Date.now()}@zveno.local`;
  const list = [{ email, role: 'editor' as const }];
  const password = 'seed-test-password-1';
  try {
    assert.equal((await seedUsers(db, list, null)).created, 1);
    assert.equal((await store.findUserByEmail(email))?.passwordHash, null);

    assert.equal((await seedUsers(db, list, password)).passwordSet, 1);
    const first = (await store.findUserByEmail(email))!;
    assert.ok(first.passwordHash);
    await store.createSession({
      userId: first.id,
      tokenHash: `seed-${email}`,
      expiresAt: new Date(Date.now() + 60_000),
    });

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
  } finally {
    const row = await findUserByEmail(db, email);
    if (row) {
      await db.delete(sessions).where(eq(sessions.userId, row.id));
      await db.delete(users).where(eq(users.id, row.id));
    }
    await connection.close();
  }
});
