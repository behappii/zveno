import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestRateLimiter } from '../packages/kernel/src/http/rate-limit.ts';

test('request limiter rejects invalid policies before any SQL and fails closed on store failure', async () => {
  const limiter = createRequestRateLimiter({ store: { consume: async () => { throw new Error('STORE_SENTINEL'); } } });
  const good = { scope: 'test.v1', key: 'opaque', limit: 5, windowMs: 900000 };
  for (const patch of [{ limit: 0 }, { limit: 2147483647 }, { limit: 1.5 }, { windowMs: 0 }, { windowMs: 86400001 },
    { scope: '' }, { scope: 'a'.repeat(129) }, { key: '' }, { key: '\0' }, { key: 'a'.repeat(257) }]) {
    await assert.rejects(async () => limiter.consumeRateLimit({ ...good, ...patch }), (e: Error) => e.message !== 'STORE_SENTINEL');
  }
  await assert.rejects(limiter.consumeRateLimit(good), /STORE_SENTINEL/);
  await assert.rejects(limiter.consumeRateLimit({ ...good, limit: 2147483646 }), /STORE_SENTINEL/);
});
