import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import defaultTheme from '../../packages/theme-default/theme.json' with { type: 'json' };
import { siteConfig } from '../../site.config.ts';
import { createDb } from '../../packages/db/src/index.ts';
import { contentTypes, createEntrySeedSchema } from '../../modules/cms/src/config.ts';
import { entries } from '../../modules/cms/src/schema.ts';
import { seedEntries } from '../../modules/cms/src/seed-entries.ts';
import { seedSettings } from './seed-settings.ts';
import { benchmarkPostIndices, parseUsage, sqlDelta, summarizeUsage } from './benchmark-usage.ts';

const size = Number(process.env.BENCH_POSTS ?? 200);
const { locales, defaultLocale } = siteConfig;
const entrySeedSchema = createEntrySeedSchema(contentTypes, locales);
const indices = new Set(benchmarkPostIndices(size));
const pages = [];
const posts = [];
const archive = { path: '/blog', kind: 'archive' };

export async function checkDatabase(url, reuse) {
  const sql = postgres(url, { max: 1 });
  try {
    if (reuse) {
      const [row] = await sql`SELECT count(*) AS total,
        count(*) FILTER (WHERE type = 'post') AS posts
        FROM entries WHERE status = 'published' AND published_revision_id IS NOT NULL`;
      assert.equal(Number(row.total), size + 20);
      assert.equal(Number(row.posts), size);
      return;
    }
    const tables = await sql`SELECT 1 FROM pg_catalog.pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema') LIMIT 1`;
    assert.equal(tables.length, 0, 'Use a new empty benchmark database');
  } finally {
    await sql.end();
  }
}

export async function seedLoad(url, reuse) {
  const corpus = [];
  for (const file of ['README.ru.md', 'docs/DEPLOYMENT.ru.md', 'docs/THEME_AUTHORING.ru.md']) {
    const text = await readFile(file, 'utf8');
    corpus.push(...text.replace(/```[^]*?```/g, '').split(/\n\s*\n/)
      .map(s => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim())
      .filter(s => s.length >= 100 && !s.startsWith('|')));
  }
  assert(corpus.length >= 10);
  const fixtures = Array.from({ length: size + 20 }, (_, i) => {
    const page = i < 20;
    const slug = page ? (i ? 'guide-' + i : 'home') : 'article-' + (i - 19);
    const title = (page ? 'Руководство по Zveno ' : 'Разработка Zveno ') + (i + 1);
    const paragraphs = Array.from({ length: 8 }, (_, j) => corpus[(i + j * 7) % corpus.length]);
    const blocks = [0, 4].map(offset => ({
      type: 'rich-text', version: 1, props: { doc: { type: 'doc',
        content: paragraphs.slice(offset, offset + 4).map(text => ({
          type: 'paragraph', content: [{ type: 'text', text }],
        })),
      } },
    }));
    const path = page ? (i ? '/' + slug : '/') : '/blog/' + slug;
    if (page || indices.has(i - 20)) (page ? pages : posts).push({ path, kind: page ? 'page' : 'post', title });
    return entrySeedSchema.parse({
      type: page ? 'page' : 'post', locale: defaultLocale, status: 'published',
      slug, title, translationGroup: crypto.randomUUID(), blocks,
      data: page ? { subtitle: title } : { kind: 'Статья', excerpt: paragraphs[0].slice(0, 150) },
    });
  });
  if (reuse) return;
  const connection = createDb(url);
  try {
    assert.equal((await connection.db.select({ id: entries.id }).from(entries).limit(1)).length, 0,
      'Use a fresh benchmark database');
    let day = 0;
    const result = await seedEntries(connection.db, fixtures, {
      authorId: null, defaultLocale, publishedAt: () => new Date(Date.UTC(2025, 0, ++day)),
    });
    assert.equal(result.inserted, fixtures.length);
    await seedSettings(connection.db, locales, siteConfig.name);
    const sql = postgres(url, { max: 1 });
    try {
      await sql`ANALYZE entries, revisions`;
    } finally {
      await sql.end();
    }
  } finally {
    await connection.close();
  }
}

function usage(pid) {
  return parseUsage(execFileSync('/bin/ps', ['-p', String(pid), '-o', 'time=,rss='], {
    encoding: 'utf8', env: { LC_ALL: 'C' },
  }));
}

async function verify(route, get) {
  const html = await get(route.path);
  if (!route.html) {
    if (route === archive) {
      const links = new Set(Array.from(html.matchAll(/href="(\/blog\/article-\d+)"/g), match => match[1]));
      const paged = defaultTheme.archiveMode === 'paged';
      const expected = paged ? 20 : size;
      assert.equal(links.size, expected, 'Unexpected number of archive cards');
      for (let i = size; i > size - expected; i--) assert(links.has('/blog/article-' + i), 'Missing article ' + i);
      if (paged) assert(html.includes('href="/blog?page=2"'), 'Missing link to the second archive page');
    } else {
      assert(html.includes(route.title) && html.includes('rich-text-body'), route.path);
    }
    route.html = html;
  }
  assert(html === route.html, 'Unexpected HTML for ' + route.path);
}

async function traffic(get, duration, clients, record) {
  const start = performance.now();
  let next = 0;
  let error;
  async function client() {
    try {
      while (!error && performance.now() - start < duration) {
        const i = next++;
        const group = Math.floor(i / 10);
        const slot = i % 10;
        const route = slot === 9 ? archive : slot % 2 === 0
          ? posts[(group * 5 + slot / 2) % posts.length]
          : pages[(group * 4 + (slot - 1) / 2) % pages.length];
        const before = performance.now();
        await verify(route, get);
        record?.(route.kind, performance.now() - before);
      }
    } catch (cause) {
      error = cause;
    }
  }
  await Promise.all(Array.from({ length: clients }, client));
  if (error) throw error;
}

function stats(list) {
  list.sort((a, b) => a - b);
  const at = p => list[Math.ceil(list.length * p / 100) - 1];
  return { count: list.length, p50: at(50), p95: at(95), p99: at(99) };
}

// Two identical crawls in a fresh process. Only the repeated crawl can hit
// the HTML cache. This measures first visits, not a cold PostgreSQL buffer pool.
async function crawl(get, pid, clients, readyMs, snapshot) {
  const routes = [archive, ...posts.flatMap((post, index) => [post, pages[index]])];
  for (const pass of ['cold', 'repeat']) {
    const before = await snapshot();
    let next = 0;
    const timings = [];
    async function client() {
      while (next < routes.length) {
        const route = routes[next++];
        const start = performance.now();
        await verify(route, get);
        timings.push({ path: route.path, ms: performance.now() - start });
      }
    }
    await Promise.all(Array.from({ length: clients }, client));
    const sql = sqlDelta(before, await snapshot());
    console.log(JSON.stringify({ pass, clients, size, readyMs, sql, rssEnd: usage(pid).mib,
      ...stats(timings.map(row => row.ms)), timings }));
  }
}

// One database per test server. Never reset shared PostgreSQL counters.
export async function measureBaseline(get, pid, mode, clients, readyMs, url, cold) {
  const sql = postgres(url, { max: 1 });
  async function snapshot() {
    const [row] = await sql`SELECT coalesce(sum(calls), 0)::float8 AS calls, coalesce(sum(rows), 0)::float8 AS rows
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND toplevel AND query NOT LIKE '%pg_stat_statements%'`;
    return row;
  }
  try {
    if (cold) return await crawl(get, pid, clients, readyMs, snapshot);
    const probes = [];
    for (const route of [pages[0], posts[0], archive]) {
      const probe = { path: route.path };
      for (const pass of ['first', 'repeat']) {
        const before = await snapshot();
        const html = await get(route.path);
        probe[pass] = sqlDelta(before, await snapshot());
        probe.bytes = Buffer.byteLength(html);
      }
      probes.push(probe);
    }
    console.log(JSON.stringify({ mode, clients, size, readyMs, probes }));
    return await concurrent(get, pid, mode, 1, clients, snapshot);
  } finally {
    await sql.end();
  }
}

export async function concurrent(get, pid, mode, round, clients = 16, snapshot) {
  for (const route of [...pages, ...posts, archive]) await verify(route, get);
  const hash = createHash('sha256');
  for (const route of [...pages, ...posts, archive]) hash.update(route.html).update('\0');
  console.log(JSON.stringify({ mode, round, size, verified: pages.length + posts.length + 1,
    archiveBytes: Buffer.byteLength(archive.html), sha256: hash.digest('hex') }));
  await traffic(get, 30000, clients);
  const before = await snapshot?.();
  const samples = [usage(pid)];
  const all = [];
  const times = { page: [], post: [], archive: [] };
  const start = performance.now();
  let sampleError;
  const timer = setInterval(() => {
    try { samples.push(usage(pid)); }
    catch (error) { sampleError = error; }
  }, 1000);
  try {
    await traffic(get, 90000, clients, (kind, ms) => {
      if (sampleError) throw sampleError;
      times[kind].push(ms);
      all.push(ms);
    });
  } finally {
    clearInterval(timer);
  }
  const elapsed = performance.now() - start;
  samples.push(usage(pid));
  const { count, ...latency } = stats(all);
  const sql = snapshot ? sqlDelta(before, await snapshot()) : undefined;
  const metrics = { rps: count * 1000 / elapsed, ...latency, ...summarizeUsage(samples, elapsed, count) };
  console.log(JSON.stringify({ mode, round, size, clients, elapsed, count, sql, ...metrics, samples: samples.length,
    page: stats(times.page), post: stats(times.post), archive: stats(times.archive) }));
  return metrics;
}
