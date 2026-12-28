type Sample = { seconds: number; mib: number };

export function parseUsage(line: string): Sample {
  const match = line.trim().match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\s+(\d+)$/);
  if (!match) throw new Error('Expected ps -o time=,rss= output');
  return {
    seconds: Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]),
    mib: Number(match[4]) / 1024,
  };
}

export function summarizeUsage(samples: Sample[], elapsedMs: number, count: number) {
  const rss = samples.map(sample => sample.mib);
  const cpuMs = (samples.at(-1)!.seconds - samples[0].seconds) * 1000;
  return {
    cpuPct: cpuMs * 100 / elapsedMs,
    cpuMsPerRequest: cpuMs / count,
    rssMean: rss.reduce((a, b) => a + b, 0) / rss.length,
    rssMax: Math.max(...rss),
    rssStart: rss[0], rssEnd: rss.at(-1),
  };
}

export function benchmarkPostIndices(size: number) {
  if (![200, 1000, 10000].includes(size)) throw new Error('BENCH_POSTS must be 200, 1000 or 10000');
  const count = size === 200 ? size : 20;
  return Array.from({ length: count }, (_, i) => Math.round(i * (size - 1) / (count - 1)));
}

export function baselineTarget(raw: string, posts: number) {
  const url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname)
    || !Number(url.port) || url.search || url.hash || ![1000, 10000].includes(posts) || url.pathname !== '/zveno_bench_' + posts) {
    throw new Error('Use an isolated local zveno_bench_1000 or zveno_bench_10000 database matching BENCH_POSTS and specify a port');
  }
  return posts;
}

type Counts = { calls: number; rows: number };

export function sqlDelta(before: Counts, after: Counts) {
  const calls = after.calls - before.calls;
  const rows = after.rows - before.rows;
  if (calls < 0 || rows < 0) throw new Error('PostgreSQL counters changed unexpectedly');
  return { calls, rows };
}
