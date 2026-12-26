import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUsage, summarizeUsage } from '../scripts/lib/benchmark-usage.ts';

test('macOS ps reports cumulative CPU time and RSS in KiB', () => {
  assert.deepEqual(parseUsage('  2:03.45  131072\n'), { seconds: 123.45, mib: 128 });
  assert.equal(parseUsage('1:02:03.50 1024').seconds, 3723.5);
  assert.throws(() => parseUsage(''));
});

test('server CPU excludes warmup and can exceed one core', () => {
  const samples = [parseUsage('0:40.00 2048'), parseUsage('0:42.00 4096'), parseUsage('0:43.00 3072')];
  assert.deepEqual(summarizeUsage(samples, 2000, 100), {
    cpuPct: 150, cpuMsPerRequest: 30, rssMean: 3, rssMax: 4, rssStart: 2, rssEnd: 3,
  });
});
