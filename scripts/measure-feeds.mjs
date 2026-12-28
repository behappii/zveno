// Use the same prepared, isolated datasets as scripts/measure-bun.mjs --baseline.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { PostgresPublicContentStore } from '../modules/cms/src/public/store-postgres.ts';
import { createSeoFeeds } from '../modules/cms/src/seo/feeds.ts';
import { checkDatabase } from './lib/benchmark-load.mjs';
import { baselineTarget } from './lib/benchmark-usage.ts';

const url = process.env.BENCH_DATABASE_URL;
const size = baselineTarget(url, Number(process.env.BENCH_POSTS));
await checkDatabase(url, true);
const client = postgres(url, { max: 1 });
try {
  await client`SET default_transaction_read_only = on`;
  const queries = [];
  const db = drizzle(client, { logger: { logQuery: (query, params) => queries.push({ query, params }) } });
  const site = { locales: ['ru', 'en'], defaultLocale: 'ru' };
  const store = new PostgresPublicContentStore(db, site);
  const options = {
    ...site, store, origin: 'https://example.test',
    settings: { async getMany() { return { 'site.name': 'Zveno', 'site.description': 'Тест' }; } },
  };
  const feeds = createSeoFeeds(options);
  const results = [];
  async function measure(mode, path, get, expectedItems) {
    queries.length = 0;
    const start = performance.now();
    const xml = await get();
    const elapsedMs = performance.now() - start;
    assert(xml);
    const tag = path === '/rss.xml' ? '<item>' : path === '/sitemap.xml' ? '<sitemap>' : '<url>';
    assert.equal(xml.split(tag).length - 1, expectedItems);
    results.push({ size, mode, path, elapsedMs, xmlBytes: Buffer.byteLength(xml),
      sha256: createHash('sha256').update(xml).digest('hex'), queries: [...queries] });
  }
  await measure('default', '/rss.xml', () => feeds.rss('ru'), 50);
  await measure('default', '/sitemap.xml', () => feeds.sitemapIndex(), 2);
  await measure('default', '/sitemap-ru.xml', () => feeds.sitemap('ru'), size + 20);
  await measure('default', '/sitemap-en.xml', () => feeds.sitemap('en'), 0);
  await measure('default', '/sitemap-ru.xml', () => feeds.sitemap('ru'), size + 20);

  // Force multiple parts and exercise the fallback without retaining their XML.
  const split = createSeoFeeds({
    ...options, sitemapCacheBytes: 0, sitemapLimits: { maxUrls: 500, maxBytes: 52_428_800 },
  });
  const last = size / 500 + 1;
  await measure('split', '/sitemap.xml', () => split.sitemapIndex(), last + 1);
  await measure('split', '/sitemap-ru-2.xml', () => split.sitemap('ru', 2), 500);
  await measure('split', `/sitemap-ru-${last}.xml`, () => split.sitemap('ru', last), 20);
  await measure('split', '/sitemap.xml', () => split.sitemapIndex(), last + 1);

  // Replay only after timing. Count raw result field bytes, excluding protocol framing.
  for (const { queries, ...row } of results) {
    let rows = 0;
    let fieldBytes = 0;
    for (const { query, params } of queries) {
      const data = await client.unsafe(query, params).raw();
      rows += data.length;
      for (const fields of data) for (const field of fields) fieldBytes += field?.length ?? 0;
    }
    console.log(JSON.stringify({ ...row, sql: queries.length, rows, fieldBytes }));
  }
} finally {
  await client.end();
}
