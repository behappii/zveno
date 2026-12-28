import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkLoginAllowed,
  recordLoginFailure,
} from '../packages/kernel/src/auth/rate-limit.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';

const at = (iso: string) => new Date(iso);

test('memory store keeps users, sessions and expiry', async () => {
  const store = new MemoryAuthStore();
  store.users.push({ id: 1, email: 'a@zveno.local', passwordHash: null, role: 'admin' });
  assert.equal((await store.findUserByEmail('a@zveno.local'))?.id, 1);
  assert.equal(await store.findUserByEmail('b@zveno.local'), null);
  assert.equal((await store.findUserById(1))?.email, 'a@zveno.local');

  const verified = (await store.findUserById(1))!;
  await store.createSession({ tokenHash: 'h1', createdAt: at('2026-10-13'), expiresAt: at('2026-10-20') }, verified);
  await store.createSession({ tokenHash: 'h2', createdAt: at('2026-09-24'), expiresAt: at('2026-10-01') }, verified);
  await store.createSession({ tokenHash: 'h3', createdAt: at('2026-09-13'), expiresAt: at('2026-10-20') }, verified);
  await store.extendSession('h1', at('2026-10-25T00:00:00Z'));
  assert.equal((await store.findSession('h1'))?.expiresAt.toISOString(), '2026-10-25T00:00:00.000Z');
  await store.deleteExpiredSessions(at('2026-10-13T00:00:00Z'));
  assert.equal(await store.findSession('h2'), null);
  assert.equal(await store.findSession('h3'), null);
  await store.deleteSession('h1');
  assert.equal(await store.findSession('h1'), null);
});

test('memory sessions keep the original creation time if the clock or a returned date changes', async () => {
  const store = new MemoryAuthStore();
  store.users.push({ id: 1, email: 'a@zveno.local', passwordHash: 'hash', role: 'admin' });
  const createdAt = at('2026-10-01');
  await store.createSession({ tokenHash: 'h1', createdAt, expiresAt: at('2026-10-08') }, store.users[0]);
  createdAt.setUTCDate(2);
  const read = (await store.findSession('h1'))!;
  assert.equal(read.createdAt.getTime(), at('2026-10-01').getTime());
  read.createdAt.setUTCDate(3);
  assert.equal((await store.findSession('h1'))?.createdAt.getTime(), at('2026-10-01').getTime());
  assert.deepEqual(read.user, { id: 1, email: 'a@zveno.local', role: 'admin' });
});

test('blocks the fifth failure of an email+ip pair inside the window', async () => {
  const store = new MemoryAuthStore();
  const start = at('2026-10-13T10:00:00Z');
  for (let index = 0; index < 4; index++) {
    await recordLoginFailure(store, 'a@zveno.local', '10.0.0.1', new Date(start.getTime() + index * 1000));
  }
  assert.deepEqual(await checkLoginAllowed(store, 'a@zveno.local', '10.0.0.1', at('2026-10-13T10:01:00Z')), {
    allowed: true,
  });
  await recordLoginFailure(store, 'a@zveno.local', '10.0.0.1', at('2026-10-13T10:01:00Z'));

  const gate = await checkLoginAllowed(store, 'a@zveno.local', '10.0.0.1', at('2026-10-13T10:05:00Z'));
  assert.deepEqual(gate, { allowed: false, retryAfterSeconds: 600 });
  // Другая почта и другой IP не затронуты.
  assert.equal((await checkLoginAllowed(store, 'b@zveno.local', '10.0.0.1', at('2026-10-13T10:05:00Z'))).allowed, true);
  assert.equal((await checkLoginAllowed(store, 'a@zveno.local', '10.0.0.2', at('2026-10-13T10:05:00Z'))).allowed, true);
  // Окно закончилось.
  assert.equal((await checkLoginAllowed(store, 'a@zveno.local', '10.0.0.1', at('2026-10-13T10:16:00Z'))).allowed, true);
});

test('blocks an ip after twenty failures across different emails', async () => {
  const store = new MemoryAuthStore();
  const now = at('2026-10-13T10:00:00Z');
  for (let index = 0; index < 20; index++) {
    await recordLoginFailure(store, `user${index}@zveno.local`, '10.0.0.9', now);
  }
  const gate = await checkLoginAllowed(store, 'fresh@zveno.local', '10.0.0.9', at('2026-10-13T10:00:30Z'));
  assert.deepEqual(gate, { allowed: false, retryAfterSeconds: 870 });
});

test('clears pair failures on success and drops old records', async () => {
  const store = new MemoryAuthStore();
  await recordLoginFailure(store, 'a@zveno.local', '10.0.0.1', at('2026-10-11T10:00:00Z'));
  await recordLoginFailure(store, 'a@zveno.local', '10.0.0.1', at('2026-10-13T10:00:00Z'));
  // Запись двухдневной давности удалена при следующей записи.
  assert.equal((await store.countFailures({ ip: '10.0.0.1', since: at('2026-10-01T00:00:00Z') })).count, 1);
  await store.clearFailures('a@zveno.local', '10.0.0.1');
  assert.equal((await store.countFailures({ ip: '10.0.0.1', since: at('2026-10-01T00:00:00Z') })).count, 0);
});
