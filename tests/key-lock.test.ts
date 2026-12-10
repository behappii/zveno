import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyLock } from '../packages/kernel/src/auth/key-lock.ts';

test('runs tasks with the same key one after another and cleans up', async () => {
  const lock = new KeyLock();
  const log: string[] = [];
  const task = (name: string, ms: number) => lock.run('a', async () => {
    log.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, ms));
    log.push(`end ${name}`);
  });
  await Promise.all([task('1', 20), task('2', 1), task('3', 1)]);
  assert.deepEqual(log, ['start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
  assert.equal(lock.size, 0);
});

test('different keys do not wait and a failure does not block the chain', async () => {
  const lock = new KeyLock();
  const failing = lock.run('a', async () => { throw new Error('boom'); });
  const next = lock.run('a', async () => 'ok');
  const other = await lock.run('b', async () => 'other');
  await assert.rejects(failing, /boom/);
  assert.equal(await next, 'ok');
  assert.equal(other, 'other');
  assert.equal(lock.size, 0);
});
