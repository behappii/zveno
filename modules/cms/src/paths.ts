const reservedPaths = new Set(['api', 'admin', 'themes']);
const servicePaths = new Set(['search', 'category', 'tag', 'contact', 'forms', 'preview', 'media', 'cms-assets', 'rss.xml', 'sitemap.xml']);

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

export function publicPath(
  entry: { type: string; locale: string; slug: string },
  defaultLocale: string,
) {
  const prefix = entry.locale === defaultLocale ? '' : `/${entry.locale}`;
  return entry.type === 'post'
    ? `${prefix}/blog/${entry.slug}`
    : entry.slug === 'home' ? `${prefix}/` : `${prefix}/${entry.slug}`;
}

export function parsePublicPath(pathname: string, locales: readonly string[], defaultLocale: string) {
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
  if (parts[0] === 'blog' && parts.length === 2) {
    return { locale, type: 'post', slug: parts[1] };
  }
  if (parts.length === 1) return { locale, type: 'page', slug: parts[0] };
  return { notFound: true as const };
}

export function adminEntryPath(type: string, id: number) {
  return `/admin/cms/${type === 'page' ? 'pages' : 'entries'}/${id}`;
}
