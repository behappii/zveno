import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { entrySeedSchema, locales } from '../../cms.config.ts';
import { createDb } from '../../packages/db/src/index.ts';
import { entries } from '../../modules/cms/src/schema.ts';
import { seedEntries } from './seed-entries.ts';
import { seedSettings } from './seed-settings.ts';
import { parseUsage, summarizeUsage } from './benchmark-usage.ts';

const pages = [];
const posts = [];
const archive = { path: '/blog', kind: 'archive' };

export async function requireEmptyDatabase(url) {
  const sql = postgres(url, { max: 1 });
  try {
    const tables = await sql`SELECT 1 FROM pg_catalog.pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema') LIMIT 1`;
    assert.equal(tables.length, 0, 'Use a new empty benchmark database');
  } finally {
    await sql.end();
  }
}

export async function seedLoad(url) {
  const corpus = [];
  for (const file of ['README.ru.md', 'docs/DEPLOYMENT.ru.md', 'docs/THEME_AUTHORING.ru.md']) {
    const text = await readFile(file, 'utf8');
    corpus.push(...text.replace(/```[^]*?```/g, '').split(/\n\s*\n/)
      .map(s => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim())
      .filter(s => s.length >= 100 && !s.startsWith('|')));
  }
  assert(corpus.length >= 10);
  const fixtures = Array.from({ length: 220 }, (_, i) => {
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
    (page ? pages : posts).push({ path, kind: page ? 'page' : 'post', title });
    return entrySeedSchema.parse({
      type: page ? 'page' : 'post', locale: 'ru', status: 'published',
      slug, title, translationGroup: crypto.randomUUID(), blocks,
      data: page ? { subtitle: title } : { kind: 'Статья', excerpt: paragraphs[0].slice(0, 150) },
    });
  });
  const connection = createDb(url);
  try {
    assert.equal((await connection.db.select({ id: entries.id }).from(entries).limit(1)).length, 0,
      'Use a fresh benchmark database');
    let day = 0;
    const result = await seedEntries(connection.db, fixtures, {
      authorId: null, publishedAt: () => new Date(Date.UTC(2025, 0, ++day)),
    });
    assert.equal(result.inserted, fixtures.length);
    await seedSettings(connection.db, locales);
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
      for (const post of posts) assert(html.includes(`href="${post.path}"`), post.path);
    } else {
      assert(html.includes(route.title) && html.includes('rich-text-body'), route.path);
    }
    route.html = html;
  }
  assert(html === route.html, 'Unexpected HTML for ' + route.path);
}

async function traffic(get, duration, record) {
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
  await Promise.all(Array.from({ length: 16 }, client));
  if (error) throw error;
}

export async function concurrent(get, pid, mode, round) {
  for (const route of [...pages, ...posts, archive]) await verify(route, get);
  console.log(JSON.stringify({ mode, round, verified: 221 }));
  await traffic(get, 30000);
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
    await traffic(get, 90000, (kind, ms) => {
      if (sampleError) throw sampleError;
      times[kind].push(ms);
      all.push(ms);
    });
  } finally {
    clearInterval(timer);
  }
  const elapsed = performance.now() - start;
  samples.push(usage(pid));
  function stats(list) {
    list.sort((a, b) => a - b);
    const at = p => list[Math.ceil(list.length * p / 100) - 1];
    return { count: list.length, p50: at(50), p95: at(95), p99: at(99) };
  }
  const { count, ...latency } = stats(all);
  const metrics = { rps: count * 1000 / elapsed, ...latency, ...summarizeUsage(samples, elapsed, count) };
  console.log(JSON.stringify({ mode, round, elapsed, count, ...metrics, samples: samples.length,
    page: stats(times.page), post: stats(times.post), archive: stats(times.archive) }));
  return metrics;
}
