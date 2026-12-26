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
