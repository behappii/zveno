// Run only against a disposable, isolated PostgreSQL database. See the Bun 1.5 plan.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import defaultTheme from '../packages/theme-default/theme.json' with { type: 'json' };
import { baselineTarget } from './lib/benchmark-usage.ts';

const [cli, server, flag] = process.argv.slice(2);
assert([undefined, '--long', '--concurrent'].includes(flag));
const cold = cli === '--cold';
const baseline = cli === '--baseline' || cold;
if (baseline) assert.equal(process.argv.length, 3, 'Expected --baseline or --cold only');
const load = baseline || flag === '--concurrent' ? await import('./lib/benchmark-load.mjs') : null;
const reuse = process.env.BENCH_REUSE === '1';
const long = flag === '--long';
assert(cli && (server || baseline) && process.env.BENCH_DATABASE_URL, 'Set BENCH_DATABASE_URL and pass the AOT CLI and server paths');
const requests = 1000;
if (baseline) baselineTarget(process.env.BENCH_DATABASE_URL, Number(process.env.BENCH_POSTS));
if (load && !baseline) {
  const db = new URL(process.env.BENCH_DATABASE_URL);
  assert(['localhost', '127.0.0.1'].includes(db.hostname) && /^\/zveno_bench_\w+$/.test(db.pathname) && !db.search,
    'Concurrent mode needs a new local zveno_bench_* database');
}
const rounds = long || load ? 3 : 10;
const dir = await mkdtemp(join(tmpdir(), 'zveno-bench-'));
const env = {
  PATH: process.env.PATH, DATABASE_URL: process.env.BENCH_DATABASE_URL,
  HOST: '127.0.0.1', PORT: '39751', PUBLIC_ORIGIN: 'http://127.0.0.1:39751',
  HTML_CACHE: '0', STORAGE: 'disk', UPLOADS_DIR: join(dir, 'uploads'), THEMES_DIR: join(dir, 'themes'),
  BUILTIN_THEME_DIR: resolve('dist/themes/default', defaultTheme.version),
  // The reused database can still refer to the previous release of Default.
  ...(load ? { THEME_PIN: 'builtin' } : {}),
};
const modes = [
  { name: 'JIT', cli: [process.execPath, '--no-env-file', 'scripts/cms.mjs'], server: [process.execPath, '--no-env-file', 'scripts/server.ts'] },
  ...(baseline ? [] : [{ name: 'AOT', cli: [resolve(cli)], server: [resolve(server)] }]),
];
const samples = { JIT: [], AOT: [] };
let reference;
async function get(path) {
  const response = await fetch(env.PUBLIC_ORIGIN + path, { signal: AbortSignal.timeout(load ? 60000 : 5000) });
  assert.equal(response.status, 200);
  return response.text();
}

function percentile(sorted, p) {
  return sorted[Math.ceil(sorted.length * p / 100) - 1];
}

async function sustained(mode, round) {
  const latencies = [];
  const windows = [];
  let measuredMs = 0;
  for (let window = 0; window < 12; window++) {
    const start = performance.now();
    let now = start;
    let count = 0;
    do {
      const before = performance.now();
      assert.equal(await get('/blog'), reference);
      now = performance.now();
      if (window >= 3) latencies.push(now - before);
      count++;
    } while (now - start < 10000);
    if (window >= 3) measuredMs += now - start;
    windows.push(Math.round(count * 1000 / (now - start)));
  }
  latencies.sort((a, b) => a - b);
  const metrics = {
    blogRps: latencies.length * 1000 / measuredMs,
    p50: percentile(latencies, 50), p95: percentile(latencies, 95), p99: percentile(latencies, 99),
  };
  console.log(JSON.stringify({ mode, round, windows, count: latencies.length, measuredMs, ...metrics }));
  return metrics;
}

function migrate(mode) {
  const start = performance.now();
  const result = spawnSync(mode.cli[0], [...mode.cli.slice(1), 'migrate'], { env, encoding: 'utf8', timeout: load ? 300000 : 30000 });
  const migrateMs = performance.now() - start;
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Applied migrations for Zveno/);
  return migrateMs;
}

async function measure(mode, round) {
  const migrateMs = load ? undefined : migrate(mode);
  const start = performance.now();
  const child = spawn(mode.server[0], mode.server.slice(1), { env, stdio: ['ignore', 'ignore', 'inherit'] });
  let spawnError;
  child.once('error', error => { spawnError = error; });
  const closed = new Promise(resolve => child.once('close', resolve));
  try {
    let health;
    while (!health) {
      if (spawnError) throw spawnError;
      assert(child.exitCode === null && performance.now() - start < 10000, 'Server failed to start');
      try { health = await get('/api/health'); } catch (error) {
        if (error.code !== 'ECONNREFUSED' && error.cause?.code !== 'ECONNREFUSED') throw error;
        await sleep(2);
      }
    }
    const readyMs = performance.now() - start;
    assert.equal(JSON.parse(health).service, 'zveno-kernel');
    if (baseline) return await load.measureBaseline(get, child.pid, mode.name, mode.clients, readyMs, env.DATABASE_URL, cold);
    if (load) return await load.concurrent(get, child.pid, mode.name, round);
    reference ??= await get('/blog');
    if (long) return await sustained(mode.name, round);
    for (let i = 0; i < 500; i++) assert.equal(await get('/blog'), reference);
    const blogStart = performance.now();
    for (let i = 0; i < requests; i++) assert.equal(await get('/blog'), reference);
    return { migrateMs, readyMs, blogRps: requests * 1000 / (performance.now() - blogStart) };
  } finally {
    if (child.pid && child.exitCode === null) child.kill();
    const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
    await closed;
    clearTimeout(timeout);
  }
}

try {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.on('error', reject).listen(39751, env.HOST, resolve));
  await new Promise(resolve => probe.close(resolve));
  if (load) {
    await load.checkDatabase(env.DATABASE_URL, baseline || reuse);
    // Keep migrations outside the timed pairs. The baseline uses a prepared database.
    if (!baseline) migrate(modes[1]);
    await load.seedLoad(env.DATABASE_URL, baseline || reuse);
  }
  if (!load) await cp(env.BUILTIN_THEME_DIR, join(env.THEMES_DIR, 'default', defaultTheme.version), { recursive: true });
  if (baseline) {
    for (const clients of [1, 16]) {
      for (const cache of cold ? ['1'] : ['0', '1']) {
        env.HTML_CACHE = cache;
        await measure({ ...modes[0], name: 'jit-cache-' + cache + '-clients-' + clients, clients }, 1);
      }
    }
  } else {
    for (let round = long || load ? 1 : 0; round <= rounds; round++) {
      for (const mode of round % 2 ? modes.toReversed() : modes) {
        const row = await measure(mode, round);
        if (round) samples[mode.name].push(row);
      }
    }
    for (const [mode, rows] of Object.entries(samples)) {
      for (const metric of Object.keys(rows[0])) {
        const values = rows.map(row => row[metric]).sort((a, b) => a - b);
        const median = (values[Math.floor((rounds - 1) / 2)] + values[Math.floor(rounds / 2)]) / 2;
        console.log(mode, metric, { median, min: values[0], max: values.at(-1) });
      }
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
