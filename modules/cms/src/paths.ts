const reservedPaths = new Set(['api', 'admin', 'themes']);
export const cmsServicePrefixes = ['search', 'contact', 'forms', 'preview', 'cms-assets'] as const;
export const reservedTaxonomies = ['category', 'tag'] as const;
const servicePaths = new Set([...cmsServicePrefixes, ...reservedTaxonomies, 'media', 'rss.xml', 'sitemap.xml']);

export type EntryRoutes = readonly { name: string; path?: string }[];

export function entryPrefix({ name, path }: EntryRoutes[number]): string {
  if (name === 'page') return '';
  if (name === 'post') return 'blog';
  return path === undefined ? name : path.split('/')[1];
}

export function isReservedServicePath(segment: string): boolean {
  return servicePaths.has(segment) || /^sitemap-[^/]+\.xml$/.test(segment);
}

function isReservedNamespace(segment: string): boolean {
  return reservedPaths.has(segment) || isReservedServicePath(segment);
}

export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const maxTermSlugLength = 200;

// Страница с таким адресом недостижима: адрес занят архивом, служебным разделом
// или читается маршрутизатором как код языка (любые две латинские буквы).
export function isReservedPageSlug(slug: string, locales: readonly string[]): boolean {
  return slug === 'blog'
    || isReservedNamespace(slug)
    || locales.includes(slug)
    || /^[a-z]{2}$/.test(slug);
}

export function taxonomyPath(term: { taxonomy: string; locale: string; slug: string }, defaultLocale: string) {
  const prefix = term.locale === defaultLocale ? '' : `/${term.locale}`;
  return `${prefix}/${encodeURIComponent(term.taxonomy)}/${encodeURIComponent(term.slug)}`;
}

export function publicPathPrefix(type: string, locale: string, defaultLocale: string, routes?: EntryRoutes) {
  const language = locale === defaultLocale ? '' : `/${locale}`;
  const prefix = entryPrefix(routes?.find(route => route.name === type) ?? { name: type });
  return prefix ? `${language}/${prefix}/` : `${language}/`;
}

export function publicPath(
  entry: { type: string; locale: string; slug: string },
  defaultLocale: string, routes?: EntryRoutes,
) {
  const prefix = publicPathPrefix(entry.type, entry.locale, defaultLocale, routes);
  return entry.type === 'page' && entry.slug === 'home' ? prefix : prefix + entry.slug;
}

export function parsePublicPath(pathname: string, locales: readonly string[], defaultLocale: string, routes?: EntryRoutes) {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); }
  catch { return { notFound: true as const }; }
  if (/[\u0000-\u0020\u007f\\]/.test(decoded)) return { notFound: true as const };
  const parts = decoded.split('/').filter(Boolean);
  if (parts[0] && isReservedNamespace(parts[0])) return { reserved: true as const };

  let locale = defaultLocale;
  if (parts[0] && locales.includes(parts[0])) {
    locale = parts.shift()!;
  } else if (parts[0] && /^[a-z]{2}$/i.test(parts[0])) {
    return { notFound: true as const };
  }
  if (parts[0] && isReservedNamespace(parts[0])) return { reserved: true as const };

  if (parts.length === 0) return { locale, type: 'page', slug: 'home' };
  if (parts[0] === 'blog' && parts.length === 1) return { locale, archive: true as const };
  if (parts.length === 2) {
    const type = parts[0] === 'blog' ? 'post' : routes?.find(route => entryPrefix(route) === parts[0])?.name;
    if (type && slugPattern.test(parts[1])) return { locale, type, slug: parts[1] };
  }
  if (parts.length === 1) return { locale, type: 'page', slug: parts[0] };
  return { notFound: true as const };
}

export function adminEntrySection(type: string) {
  if (type === 'page') return 'pages';
  if (type === 'post') return 'entries';
  return `content/${type}`;
}

export function adminEntryBase(type: string) {
  return `/admin/cms/${adminEntrySection(type)}`;
}

export function adminEntryPath(type: string, id: number) {
  return `${adminEntryBase(type)}/${id}`;
}
