import type { ArchiveCard as ThemeArchiveCard, TranslationLink } from '@zveno/theme-kit';
import type { PublishedSeoEntry } from '../seo/types.ts';
import type { EntryRecord } from '../entries/store.ts';
import type { TaxonomyDefinition } from '../taxonomies/types.ts';
import { isReservedServicePath, publicPath, type EntryRoutes } from '../paths.ts';

export type PublicStoreConfig = {
  locales: readonly string[];
  defaultLocale: string;
  types?: readonly string[];
  routes?: EntryRoutes;
  taxonomies?: readonly TaxonomyDefinition[];
};

// A legacy allowlist can limit visibility, but cannot declare new routes.
export function publicTypes(config: PublicStoreConfig) {
  const declared = new Set(['page', 'post', ...(config.routes ?? []).map(({ name }) => name)]);
  return config.types?.filter(name => declared.has(name)) ?? [...declared];
}

export type ArchiveCard = ThemeArchiveCard & {
  publishedAt: Date | null;
};
export type ArchivePage = {
  items: ArchiveCard[];
  total: number;
  translations: { group: string; locale: string }[];
};

export interface PublicContentStore {
  find(path: string): Promise<PublishedSeoEntry | null>;
  resolveRedirect(path: string): Promise<import('../redirects/store.ts').ResolvedRedirect | null>;
  list(query: { locale: string; type: string; page: number; perPage: number }): Promise<{ items: PublishedSeoEntry[]; total: number }>;
  translations(group: string): Promise<TranslationLink[]>;
  assertRoutesAvailable(): Promise<void>;
}

export function toPublicEntry(row: EntryRecord, locales: readonly string[], publishedRevisionAt: Date): PublishedSeoEntry | null {
  if (row.status !== 'published' || !locales.includes(row.locale)) return null;
  return {
    seo: structuredClone(row.seo ?? { noindex: false }), publishedRevisionAt,
    id: row.id, type: row.type, locale: row.locale, translationGroup: row.translationGroup,
    slug: row.slug, status: row.status, title: row.title,
    data: structuredClone(row.data), blocks: structuredClone(row.blocks),
    ...(row.termIds === undefined ? {} : { termIds: [...row.termIds] }),
    publishedAt: row.publishedAt ? new Date(row.publishedAt) : null,
  };
}

export function assertPublicRouteAvailability(
  rows: readonly { id: number; type: string; locale: string; slug: string }[],
  locales: readonly string[], defaultLocale: string,
): void {
  const conflicts = rows.filter((row) => row.type === 'page' && locales.includes(row.locale)
    && isReservedServicePath(row.slug));
  if (conflicts.length) throw new Error(`CMS public route collisions: ${conflicts.map((row) => `id=${row.id} ${publicPath(row, defaultLocale)}`).join(', ')}`);
}
