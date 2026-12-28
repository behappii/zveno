import test from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkPostIndices, parseUsage, summarizeUsage } from '../scripts/lib/benchmark-usage.ts';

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

test('large benchmarks cover the first, middle and last posts without a full crawl', () => {
  for (const size of [1000, 10000]) {
    const indices = benchmarkPostIndices(size);
    assert.equal(indices.length, 20);
    assert.equal(indices[0], 0);
    assert.equal(indices.at(-1), size - 1);
    assert.equal(new Set(indices).size, indices.length);
    assert(indices.some(i => Math.abs(i - size / 2) < size / 20));
  }
  assert.equal(benchmarkPostIndices(200).length, 200);
  assert.throws(() => benchmarkPostIndices(-1));
});

test('baseline uses isolated databases only and measures work between two samples', async () => {
  const { baselineTarget, sqlDelta } = await import('../scripts/lib/benchmark-usage.ts');
  assert.equal(baselineTarget('postgres://tester@127.0.0.1:5000/zveno_bench_1000', 1000), 1000);
  for (const url of ['postgres://host:5432/zveno_bench_1000', 'postgres://localhost:5432/sample',
    'postgres://localhost/zveno_bench_1000', 'postgres://localhost:0/zveno_bench_1000',
    'postgres://localhost:5432/zveno_bench_1000?host=remote', 'postgres://localhost:5432/zveno_bench_10000']) {
    assert.throws(() => baselineTarget(url, 1000));
  }
  assert.deepEqual(sqlDelta({ calls: 9, rows: 11 }, { calls: 16, rows: 241 }), { calls: 7, rows: 230 });
  assert.throws(() => sqlDelta({ calls: 9, rows: 11 }, { calls: 1, rows: 5 }));
});
