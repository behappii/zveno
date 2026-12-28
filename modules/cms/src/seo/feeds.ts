import type { RssEntry } from './types.ts';
import type { SettingsServices } from '../../../../packages/module-kit/src/index.ts';
import { canonical } from './metadata.ts';
import { createSitemap, type SitemapOptions } from './sitemap.ts';
import { buildRss } from './xml.ts';

type FeedOptions = SitemapOptions & {
  store: {
    /** At most 50 indexable posts, newest first. */
    rssEntries(locale: string): Promise<RssEntry[]>;
  };
  settings: Pick<SettingsServices, 'getMany'>;
};

export function createSeoFeeds(options: FeedOptions) {
  const { store, settings, origin, locales, defaultLocale } = options;
  return {
    ...createSitemap(options),
    async rss(locale: string) {
      if (!locales.includes(locale)) return null;
      const values = await settings.getMany(['site.name', 'site.description'], locale);
      const items = (await store.rssEntries(locale)).map((entry) => ({
        title: entry.title,
        link: canonical(entry, origin, defaultLocale),
        guid: `urn:zveno:entry:${entry.id}`,
        ...(entry.publishedAt ? { pubDate: entry.publishedAt.toUTCString() } : {}),
        description: entry.excerpt,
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
