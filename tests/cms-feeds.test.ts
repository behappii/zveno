import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeoFeeds } from '../modules/cms/src/seo/feeds.ts';
import { buildSitemap, buildSitemapIndex } from '../modules/cms/src/seo/xml.ts';
import type { SitemapEntry, SitemapRange } from '../modules/cms/src/seo/types.ts';

const origin = 'https://site.test';
const publishedRevisionAt = new Date('2026-03-14T01:02:03.456Z');
const lastmod = publishedRevisionAt.toISOString();
const entry = (id: number, slug = 'post-' + id): SitemapEntry => ({
  id, slug, locale: 'ru', type: 'post', translationGroup: 'group-' + id, publishedRevisionAt,
});
const expected = (slug: string) => {
  const loc = origin + '/blog/' + slug;
  return { loc, lastmod, alternates: [{ locale: 'ru', href: loc }] };
};
const defaults = {
  origin, locales: ['ru', 'en'], defaultLocale: 'ru',
  settings: { async getMany() { return {}; } },
};
function fixture(get: (range?: SitemapRange) => Promise<SitemapEntry[]>, options: Partial<Parameters<typeof createSeoFeeds>[0]> = {}) {
  return createSeoFeeds({
    ...defaults, store: { sitemapEntries: get, async rssEntries() { throw new Error('unexpected RSS query'); } },
    ...options,
  });
}

test('index, translated pages and concurrent requests share one split in configured locale order', async () => {
  let reads = 0;
  const feeds = fixture(async () => {
    reads++;
    return [{ ...entry(1), locale: 'en', slug: 'first' }, { ...entry(2), translationGroup: 'group-1' }, entry(3)];
  }, { sitemapLimits: { maxUrls: 1, maxBytes: 1024 } });
  assert.equal(await feeds.sitemap('ru', 0), null);
  assert.equal(await feeds.sitemap('de'), null);
  assert.equal(reads, 0);
  const [index, first, second] = await Promise.all([feeds.sitemapIndex(), feeds.sitemap('ru'), feeds.sitemap('ru', 2)]);
  assert.equal(index, buildSitemapIndex(['ru', 'ru-2', 'en'].map(key => origin + '/sitemap-' + key + '.xml')));
  const alternates = [{ locale: 'ru', href: origin + '/blog/post-2' }, { locale: 'en', href: origin + '/en/blog/first' }];
  assert.equal(first, buildSitemap([{ loc: alternates[0].href, lastmod, alternates }]));
  assert.equal(second, buildSitemap([expected('post-3')]));
  assert.equal(await feeds.sitemap('en'), buildSitemap([{ loc: alternates[1].href, lastmod, alternates }]));
  assert.equal(await feeds.sitemap('en', 2), null);
  assert.equal(reads, 1);
});

test('sitemap counts the UTF-8 bytes of escaped XML including the wrapper and permits an exact fit', async () => {
  const rows = [entry(1, 'a&b'), entry(2, 'c&d')];
  const get = async () => rows;
  const xml = buildSitemap(rows.map(row => expected(row.slug)));
  const maxBytes = Buffer.byteLength(xml);
  const make = (limit: number) => fixture(get, { sitemapLimits: { maxBytes: limit, maxUrls: 50 } });
  assert.equal(await make(maxBytes).sitemap('ru'), xml);
  const split = make(maxBytes - 1);
  assert.equal(await split.sitemap('ru'), buildSitemap([expected('a&b')]));
  assert.equal(await split.sitemap('ru', 2), buildSitemap([expected('c&d')]));
  assert.equal(await split.sitemap('en'), buildSitemap([]));
  await assert.rejects(make(Buffer.byteLength(buildSitemap([expected('a&b')])) - 1).sitemapIndex(), /exceeds limits/);
});

test('a late read cannot overwrite the split built after a publication', async () => {
  let revision = 0;
  let resolve!: (rows: SitemapEntry[]) => void;
  const slow = new Promise<SitemapEntry[]>(done => { resolve = done; });
  let reads = 0;
  const feeds = fixture(async () => ++reads === 1 ? slow : [entry(2)], { sitemapVersion: () => revision });
  const first = feeds.sitemap('ru');
  revision++;
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-2')]));
  resolve([entry(1)]);
  await first;
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-2')]));
  assert.equal(reads, 2);
});

test('failed builds are retried and an expired split is refreshed', async () => {
  let now = 0;
  let reads = 0;
  const get = async () => {
    if (++reads === 1) throw new Error('temporary failure');
    return [entry(reads)];
  };
  const feeds = fixture(get, { now: () => now });
  await assert.rejects(feeds.sitemapIndex(), /temporary failure/);
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-2')]));
  now = 59_999;
  await feeds.sitemapIndex();
  assert.equal(reads, 2);
  now++;
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-3')]));
});

test('RSS reads only localized posts and live settings, preserving missing dates and stable GUIDs', async () => {
  let reads = 0;
  const feeds = createSeoFeeds({
    ...defaults,
    settings: { async getMany(_, locale) { return { 'site.name': locale + '-' + reads }; } },
    store: {
      async sitemapEntries() { throw new Error('unexpected sitemap query'); },
      async rssEntries(locale) {
        reads++;
        assert.equal(locale, 'en');
        return [{ id: 8, slug: 'sample', type: 'post', locale, title: '<title>', excerpt: 'A & B', publishedAt: null }];
      },
    },
  });
  assert.equal(await feeds.rss('de'), null);
  assert.equal(reads, 0);
  const xml = await feeds.rss('en');
  assert.ok(xml);
  assert.match(xml, /<title>en-0<\/title>/);
  assert.match(xml, /<title>&lt;title&gt;<\/title><link>https:\/\/site\.test\/en\/blog\/sample<\/link>/);
  assert.match(xml, /<guid isPermaLink="false">urn:zveno:entry:8<\/guid><description>A &amp; B<\/description>/);
  assert.doesNotMatch(xml, /pubDate/);
  assert.match((await feeds.rss('en'))!, /<title>en-1<\/title>/);
  assert.equal(reads, 2);
});

test('a split survives XML eviction and uncached parts share a range read including translations', async () => {
  const calls: (SitemapRange | undefined)[] = [];
  const en = { ...entry(4, 'four'), locale: 'en', translationGroup: 'group-3' };
  const maxBytes = Buffer.byteLength(buildSitemap([expected('post-1')])) + 100;
  const feeds = fixture(async range => {
    calls.push(range);
    if (!range) return [entry(1), entry(2), entry(3), en];
    assert.deepEqual(range, { locale: 'ru', firstId: 3, lastId: 3 });
    return [entry(3), en];
  }, {
    sitemapLimits: { maxUrls: 50, maxBytes },
    sitemapCacheBytes: Buffer.byteLength(buildSitemap([expected('post-1')])),
  });
  const index = await feeds.sitemapIndex();
  assert.match(index, /sitemap-ru-3.xml/);
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-1')]));
  assert.equal(await feeds.sitemap('ru', 4), null);
  const links = [{ locale: 'ru', href: origin + '/blog/post-3' }, { locale: 'en', href: origin + '/en/blog/four' }];
  const expectedPart = buildSitemap([{ ...expected('post-3'), alternates: links }]);
  assert.deepEqual(await Promise.all([feeds.sitemap('ru', 3), feeds.sitemap('ru', 3)]), [expectedPart, expectedPart]);
  assert.equal(await feeds.sitemapIndex(), index);
  assert.deepEqual(calls, [undefined, { locale: 'ru', firstId: 3, lastId: 3 }]);
});

test('a failed range read is retried and an empty locale needs no extra select', async () => {
  let reads = 0;
  let retries = 0;
  const feeds = fixture(async range => {
    if (!range) reads++;
    else if (!retries++) throw new Error('range failed');
    return [entry(1), entry(2)];
  }, { sitemapCacheBytes: 0 });
  await feeds.sitemapIndex();
  assert.equal(await feeds.sitemap('en'), buildSitemap([]));
  await assert.rejects(feeds.sitemap('ru'), /range failed/);
  assert.equal(await feeds.sitemap('ru'), buildSitemap([expected('post-1'), expected('post-2')]));
  assert.equal(reads, 1);
  assert.equal(retries, 2);
});

test('range rendering preserves alternate links when another type shares the same group and locale', async () => {
  const post = entry(3);
  const page = { ...entry(1), slug: 'home', type: 'page', translationGroup: post.translationGroup };
  const make = (sitemapCacheBytes: number) => fixture(async () => [page, post], {
    sitemapLimits: { maxUrls: 1, maxBytes: 1024 }, sitemapCacheBytes,
  });
  const retained = make(4096);
  const ranged = make(0);
  for (const part of [1, 2]) {
    const xml = await retained.sitemap('ru', part);
    assert.ok(xml);
    assert.equal(xml.split('<url>').length - 1, 1);
    assert.equal(xml.split('hreflang=').length - 1, 2);
    assert.equal(await ranged.sitemap('ru', part), xml);
  }
});

for (const during of ['split', 'range'] as const) {
  test(`a publication during the ${during} read never mixes old sitemap boundaries with newer entries`, async () => {
    let version = 0;
    let retries = 0;
    let resume!: () => void;
    let reached!: () => void;
    const waiting = new Promise<void>(resolve => { resume = resolve; });
    const started = new Promise<void>(resolve => { reached = resolve; });
    const feeds = fixture(async range => {
      const firstRead = !version;
      if (!firstRead && !range) retries++;
      if (firstRead && Boolean(range) === (during === 'range')) {
        reached();
        await waiting;
      }
      const ids = firstRead && !range ? [1, 3, 4] : [1, 2, 3, 4];
      return ids.filter(id => !range || (id >= range.firstId && id <= range.lastId)).map(id => entry(id));
    }, {
      sitemapCacheBytes: 0, sitemapVersion: () => version,
      sitemapLimits: { maxUrls: 2, maxBytes: 4096 },
    });
    if (during === 'range') await feeds.sitemapIndex();
    const responses = Promise.all([feeds.sitemap('ru'), feeds.sitemap('ru')]);
    await started;
    version++;
    resume();
    const fresh = buildSitemap([expected('post-1'), expected('post-2')]);
    assert.deepEqual(await responses, [fresh, fresh]);
    assert.equal(retries, 1);
    assert.equal(await feeds.sitemap('ru', 2), buildSitemap([expected('post-3'), expected('post-4')]));
  });
}
