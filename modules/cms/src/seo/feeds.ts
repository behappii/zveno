import type { PublishedSeoEntry, SitemapItem } from './types.ts';
import type { SettingsServices } from '../../../../packages/module-kit/src/index.ts';
import { canonical, alternates } from './metadata.ts';
import { buildSitemapIndex, buildRss, sitemapOpen, sitemapClose, sitemapItem } from './xml.ts';

type FeedOptions = {
  store: { feedEntries(): Promise<PublishedSeoEntry[]> };
  settings: SettingsServices;
  origin: string;
  locales: readonly string[];
  defaultLocale: string;
  sitemapLimits?: { maxUrls: number; maxBytes: number };
};

export function createSeoFeeds({
  store, settings, origin, locales, defaultLocale,
  sitemapLimits = { maxUrls: 50000, maxBytes: 52428800 },
}: FeedOptions) {
  async function parts() {
    const entries = (await store.feedEntries())
      .filter((entry) => entry.status === 'published' && !entry.seo?.noindex
        && locales.includes(entry.locale) && ['page', 'post'].includes(entry.type))
      .sort((a, b) => a.id - b.id);
    const groups = new Map<string, PublishedSeoEntry[]>();
    for (const entry of entries) {
      const group = groups.get(entry.translationGroup) ?? [];
      group.push(entry);
      groups.set(entry.translationGroup, group);
    }
    for (const group of groups.values()) {
      group.sort((a, b) => locales.indexOf(a.locale) - locales.indexOf(b.locale));
    }
    const result = new Map<string, string[]>();
    const wrapperBytes = Buffer.byteLength(sitemapOpen + sitemapClose);
    for (const locale of locales) {
      const chunks: string[] = [];
      let content = '';
      let count = 0;
      let bytes = wrapperBytes;
      for (const entry of entries) {
        if (entry.locale !== locale) continue;
        const item: SitemapItem = {
          loc: canonical(entry, origin, defaultLocale),
          lastmod: entry.publishedRevisionAt.toISOString(),
          alternates: alternates(groups.get(entry.translationGroup)!, origin, defaultLocale),
        };
        const xml = sitemapItem(item);
        const size = Buffer.byteLength(xml);
        if (size + wrapperBytes > sitemapLimits.maxBytes || sitemapLimits.maxUrls < 1) {
          throw new Error('Sitemap item exceeds limits');
        }
        if (count >= sitemapLimits.maxUrls || bytes + size > sitemapLimits.maxBytes) {
          chunks.push(sitemapOpen + content + sitemapClose);
          content = '';
          count = 0;
          bytes = wrapperBytes;
        }
        content += xml;
        count++;
        bytes += size;
      }
      chunks.push(sitemapOpen + content + sitemapClose);
      result.set(locale, chunks);
    }
    return result;
  }

  return {
    async sitemapIndex() {
      const allParts = await parts();
      const urls = locales.flatMap((locale) => allParts.get(locale)!.map((_, index) =>
        new URL(`/sitemap-${locale}${index ? `-${index + 1}` : ''}.xml`, origin).href));
      const xml = buildSitemapIndex(urls);
      if (urls.length > 50000 || Buffer.byteLength(xml) > 52428800) {
        throw new Error('Sitemap index exceeds limits');
      }
      return xml;
    },
    async sitemap(locale: string, part = 1) {
      if (!locales.includes(locale) || !Number.isSafeInteger(part) || part < 1) return null;
      return (await parts()).get(locale)?.[part - 1] ?? null;
    },
    async rss(locale: string) {
      if (!locales.includes(locale)) return null;
      const values = await settings.getMany(['site.name', 'site.description'], locale);
      const time = (entry: PublishedSeoEntry) => entry.publishedAt ? new Date(entry.publishedAt).getTime() : -Infinity;
      const items = (await store.feedEntries())
        .filter((entry) => entry.status === 'published' && entry.type === 'post'
          && entry.locale === locale && !entry.seo?.noindex)
        .sort((a, b) => time(b) - time(a) || b.id - a.id)
        .slice(0, 50)
        .map((entry) => ({
          title: entry.title,
          link: canonical(entry, origin, defaultLocale),
          guid: `urn:zveno:entry:${entry.id}`,
          ...(entry.publishedAt ? { pubDate: new Date(entry.publishedAt).toUTCString() } : {}),
          description: typeof entry.data.excerpt === 'string' ? entry.data.excerpt : '',
        }));
      return buildRss({
        title: typeof values['site.name'] === 'string' ? values['site.name'] : '',
        description: typeof values['site.description'] === 'string' ? values['site.description'] : '',
        link: new URL(`${locale === defaultLocale ? '' : `/${locale}`}/blog`, origin).href,
        locale,
        items,
      });
    },
  };
}
