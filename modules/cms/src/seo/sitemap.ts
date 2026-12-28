import type { EntryRoutes } from '../paths.ts';
import { canonical } from './metadata.ts';
import type { SitemapEntry, SitemapItem, SitemapRange } from './types.ts';
import { buildSitemap, buildSitemapIndex, sitemapOpen, sitemapClose, sitemapItem } from './xml.ts';

const limits = { maxUrls: 50_000, maxBytes: 52_428_800 };
const wrapperBytes = Buffer.byteLength(sitemapOpen + sitemapClose);

export type SitemapOptions = {
  store: {
    /** Indexable entries by ascending id, including translations of the selected range. */
    sitemapEntries(range?: SitemapRange): Promise<SitemapEntry[]>;
  };
  origin: string;
  locales: readonly string[];
  defaultLocale: string;
  routes?: EntryRoutes;
  sitemapLimits?: typeof limits;
  sitemapVersion?: () => number;
  sitemapCacheBytes?: number;
  now?: () => number;
};

type Part = { range: SitemapRange; xml?: string; pending?: Promise<string | null> };
type Item = SitemapItem & { id: number };

export function createSitemap({
  store, origin, locales, defaultLocale, routes, sitemapLimits = limits,
  sitemapVersion = () => 0, sitemapCacheBytes = 16 * 1024 * 1024, now = () => performance.now(),
}: SitemapOptions) {
  function byLocale(entries: readonly SitemapEntry[]) {
    // All translations of a group share one list, populated before serialization.
    const groups = new Map<string, { locale: string; href: string }[]>();
    const buckets = new Map(locales.map(locale => [locale, [] as Item[]]));
    for (const entry of entries) {
      const items = buckets.get(entry.locale);
      if (!items) continue;
      const loc = canonical(entry, origin, defaultLocale, routes);
      const links = groups.get(entry.translationGroup) ?? [];
      links.push({ locale: entry.locale, href: loc });
      groups.set(entry.translationGroup, links);
      items.push({ id: entry.id, loc, lastmod: entry.publishedRevisionAt.toISOString(), alternates: links });
    }
    for (const links of groups.values()) {
      links.sort((a, b) => locales.indexOf(a.locale) - locales.indexOf(b.locale));
    }
    return buckets;
  }

  async function build(requested?: { locale: string; part: number }) {
    const parts = new Map<string, Part[]>();
    const urls: string[] = [];
    let remaining = requested ? 0 : sitemapCacheBytes;
    const { maxUrls, maxBytes } = sitemapLimits;
    for (const [locale, items] of byLocale(await store.sitemapEntries())) {
      if (requested && requested.locale !== locale) continue;
      const chunks: Part[] = [];
      let start = 0;
      let content = '';
      let bytes = wrapperBytes;
      const keep = () => requested ? requested.part === chunks.length + 1 : bytes <= remaining;
      function finish(end: number) {
        if (urls.length >= limits.maxUrls) throw new Error('Sitemap index exceeds limits');
        const suffix = chunks.length ? `-${chunks.length + 1}` : '';
        urls.push(new URL(`/sitemap-${locale}${suffix}.xml`, origin).href);
        const firstId = items[start]?.id ?? 0;
        const lastId = items[end - 1]?.id ?? 0;
        const part: Part = { range: { locale, firstId, lastId } };
        if (keep() || !items.length) {
          part.xml = sitemapOpen + content + sitemapClose;
          remaining -= bytes;
        }
        chunks.push(part);
        start = end;
        content = '';
        bytes = wrapperBytes;
      }
      for (const [i, item] of items.entries()) {
        const xml = sitemapItem(item);
        const size = Buffer.byteLength(xml);
        if (size + wrapperBytes > maxBytes || maxUrls < 1) throw new Error('Sitemap item exceeds limits');
        if (i - start >= maxUrls || bytes + size > maxBytes) finish(i);
        bytes += size;
        if (keep()) content += xml;
      }
      finish(items.length);
      parts.set(locale, chunks);
    }
    const index = buildSitemapIndex(urls);
    if (Buffer.byteLength(index) > limits.maxBytes) throw new Error('Sitemap index exceeds limits');
    return { parts, index };
  }

  // Share the build across requests. A late failure from a previous generation
  // must never clear the promise for a more recent publication.
  let cached: { version: number; expires: number; promise: ReturnType<typeof build> } | undefined;
  async function sitemapSet(version: number) {
    if (cached && cached.version === version && cached.expires > now()) return cached.promise;
    const current = { version, expires: Infinity, promise: build() };
    cached = current;
    try {
      const result = await current.promise;
      current.expires = now() + 60_000;
      return result;
    } catch (error) {
      if (cached === current) cached = undefined;
      throw error;
    }
  }

  async function readPart(range: SitemapRange, part: number, version: number) {
    const entries = version === sitemapVersion() ? await store.sitemapEntries(range) : null;
    if (!entries || version !== sitemapVersion()) {
      // A publication crossed the two queries. Retry once from a single snapshot,
      // retaining just the requested document outside the shared cache.
      const { locale } = range;
      return (await build({ locale, part })).parts.get(locale)?.[part - 1]?.xml ?? null;
    }
    // A group can span different content types even within the same locale.
    // Keep every alternate, then emit only the URLs assigned to this file.
    const items = byLocale(entries).get(range.locale)!
      .filter(({ id }) => id >= range.firstId && id <= range.lastId);
    const xml = buildSitemap(items);
    if (items.length > sitemapLimits.maxUrls || Buffer.byteLength(xml) > sitemapLimits.maxBytes) {
      throw new Error('Sitemap part exceeds limits');
    }
    return xml;
  }

  return {
    async sitemapIndex() {
      return (await sitemapSet(sitemapVersion())).index;
    },
    async sitemap(locale: string, part = 1) {
      if (!locales.includes(locale) || !Number.isSafeInteger(part) || part < 1) return null;
      const version = sitemapVersion();
      const chunk = (await sitemapSet(version)).parts.get(locale)?.[part - 1];
      if (!chunk) return null;
      if (chunk.xml !== undefined) return chunk.xml;
      // Beyond the XML budget, keep the split and fetch only this file and its translations.
      chunk.pending ??= readPart(chunk.range, part, version).finally(() => { chunk.pending = undefined; });
      return chunk.pending;
    },
  };
}
