import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  MIN_PASSWORD_LENGTH,
  hashPassword,
  verifyPassword,
} from '../packages/kernel/src/auth/passwords.ts';
import {
  SESSION_RENEW_BELOW_MS,
  SESSION_TTL_MS,
  createSessionToken,
  csrfTokenFor,
  hashSessionToken,
  safeEqual,
} from '../packages/kernel/src/auth/sessions.ts';

test('hashes passwords with argon2id and verifies them', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(hash, 'correct horse battery'), true);
  assert.equal(await verifyPassword(hash, 'wrong horse battery'), false);
});

test('rejects short passwords and never accepts a missing or broken hash', async () => {
  assert.equal(MIN_PASSWORD_LENGTH, 12);
  await assert.rejects(() => hashPassword('short'), /12/);
  assert.equal(await verifyPassword(null, 'anything at all'), false);
  assert.equal(await verifyPassword('not-a-hash', 'anything at all'), false);
});

test('session tokens are random, hashed with SHA-256 and give a CSRF value', () => {
  const first = createSessionToken();
  const second = createSessionToken();
  assert.notEqual(first, second);
  assert.equal(Buffer.from(first, 'base64url').length, 32);
  assert.equal(hashSessionToken(first), createHash('sha256').update(first).digest('hex'));
  assert.equal(
    csrfTokenFor(first),
    createHash('sha256').update(`zveno-csrf:${first}`).digest('base64url'),
  );
  assert.notEqual(csrfTokenFor(first), csrfTokenFor(second));
});

test('compares strings safely and keeps the agreed lifetimes', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(SESSION_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(SESSION_RENEW_BELOW_MS, 6 * 24 * 60 * 60 * 1000);
});
