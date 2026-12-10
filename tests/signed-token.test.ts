import assert from 'node:assert/strict';
import test from 'node:test';
import { createSignedTokenService } from '../packages/kernel/src/http/signed-token.ts';

const secret = 'ab'.repeat(32);
const start = Date.parse('2026-11-08T00:00:00Z');
test('signed tokens bind purpose payload key and exact expiry without accepting tampering', () => {
  let ms = start;
  const service = createSignedTokenService({ secret, now: () => new Date(ms) });
  const input = { purpose: 'test.submit', payload: { locale: 'ru', nonce: 'random' }, expiresAt: new Date(start + 1800000) };
  const token = service.signToken(input);
  assert.deepEqual(service.verifyToken(token, 'test.submit'), { locale: 'ru', nonce: 'random' });
  assert.equal(service.verifyToken(token, 'foreign'), null);
  assert.equal(createSignedTokenService({ secret: 'cd'.repeat(32), now: () => new Date(start) }).verifyToken(token, 'test.submit'), null);
  const parts = token.split('.');
  for (const bad of ['', 'v2.' + parts.slice(1).join('.'), token + '.extra', token.slice(0, -8), 'x'.repeat(4097), 'v1.%%%%.bad',
    `v1.${Buffer.from('{}').toString('base64url')}.${parts[2]}`,
    `v1.${parts[1]}.${'A'.repeat(43)}`]) assert.equal(service.verifyToken(bad, 'test.submit'), null, bad.slice(0, 30));
  ms = start + 1799999; assert.ok(service.verifyToken(token, 'test.submit'));
  ms++; assert.equal(service.verifyToken(token, 'test.submit'), null);
  ms++; assert.equal(service.verifyToken(token, 'test.submit'), null);
});

test('signing rejects lossy JSON values and client keys are opaque and domain separated', () => {
  const s = createSignedTokenService({ secret, now: () => new Date(start) });
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  for (const payload of [{ n: NaN }, { n: undefined }, cyclic, { n: Infinity }]) {
    assert.throws(() => s.signToken({ purpose: 'test', payload, expiresAt: new Date(start + 1000) }));
  }
  assert.throws(() => s.signToken({ purpose: 'test', payload: {}, expiresAt: new Date(start) }));
  const key = s.clientKey('192.0.2.1');
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.equal(key, s.clientKey('192.0.2.1'));
  assert.notEqual(key, s.clientKey('192.0.2.2'));
  assert.notEqual(key, createSignedTokenService({ secret: 'cd'.repeat(32) }).clientKey('192.0.2.1'));
});

test('nested arrays cannot silently transform signed payloads through toJSON or getters', () => {
  const service = createSignedTokenService({ secret, now: () => new Date(start) });
  const hiddenToJson = ['original'];
  Object.defineProperty(hiddenToJson, 'toJSON', { value: () => ['changed'] });
  const accessor = [1]; let reads = 0;
  Object.defineProperty(accessor, '0', { enumerable: true, get() { return ++reads === 1 ? 1 : undefined; } });
  const inheritedToJson = Object.setPrototypeOf(['original'], Object.assign(Object.create(Array.prototype), { toJSON: () => ['changed'] }));
  for (const nested of [hiddenToJson, accessor, inheritedToJson]) {
    assert.throws(() => service.signToken({ purpose: 'test', payload: { nested }, expiresAt: new Date(start + 1000) }));
  }
  assert.equal(reads, 0, 'Signing must reject accessors without executing application code');
  const token = service.signToken({ purpose: 'test', payload: { nested: ['original', { value: 1 }, null] }, expiresAt: new Date(start + 1000) });
  assert.deepEqual(service.verifyToken(token, 'test'), { nested: ['original', { value: 1 }, null] });
});
