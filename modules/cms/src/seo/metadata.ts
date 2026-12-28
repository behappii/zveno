import { publicPath, type EntryRoutes } from '../paths.ts';
import type { PublishedSeoEntry } from './types.ts';
import type { SeoMetadata } from '@zveno/theme-kit';

type SeoTranslation = Pick<PublishedSeoEntry, 'type' | 'locale' | 'slug' | 'status' | 'seo'>;

export function canonical(
  entry: Pick<SeoTranslation, 'type' | 'locale' | 'slug'>, origin: string, defaultLocale: string, routes?: EntryRoutes,
) {
  return new URL(publicPath(entry, defaultLocale, routes), origin).href;
}

export function alternates(entries: readonly SeoTranslation[], origin: string, defaultLocale: string, routes?: EntryRoutes) {
  return entries.filter((entry) => entry.status === 'published' && !entry.seo?.noindex)
    .map((entry) => ({ locale: entry.locale, href: canonical(entry, origin, defaultLocale, routes) }));
}

export function buildMetadata(
  entry: PublishedSeoEntry,
  settings: {
    name: string; description: string; defaultLocale: string; translations: readonly SeoTranslation[];
    image?: string; routes?: EntryRoutes;
  },
  origin: string,
): SeoMetadata {
  const seo = entry.seo ?? { noindex: false };
  const excerpt = typeof entry.data.excerpt === 'string' ? entry.data.excerpt : '';
  return {
    title: (seo.title?.trim() || [entry.title, settings.name].filter(Boolean).join(' · ')).slice(0, 300),
    description: (seo.description?.trim() || excerpt || settings.description || '').slice(0, 500),
    canonical: canonical(entry, origin, settings.defaultLocale, settings.routes),
    noindex: seo.noindex,
    ...(settings.image ? { image: settings.image } : {}),
    alternates: seo.noindex ? [] : alternates(settings.translations, origin, settings.defaultLocale, settings.routes),
  };
}
