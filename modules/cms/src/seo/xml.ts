import type { SitemapItem, RssChannel } from './types.ts';

export function escapeXml(value: string): string {
  return Array.from(value, (character) => {
    const n = character.codePointAt(0)!;
    const allowed = n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff)
      || (n >= 0xe000 && n <= 0xfffd) || (n >= 0x10000 && n <= 0x10ffff);
    return allowed ? character : '\ufffd';
  }).join('').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/\ufffd/g, '&#xFFFD;');
}

const declaration = '<?xml version="1.0" encoding="UTF-8"?>';
export const sitemapOpen = declaration + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">';
export const sitemapClose = '</urlset>';

export function sitemapItem(item: SitemapItem) {
  const links = item.alternates.map((a) =>
    `<xhtml:link rel="alternate" hreflang="${escapeXml(a.locale)}" href="${escapeXml(a.href)}"/>`).join('');
  return `<url><loc>${escapeXml(item.loc)}</loc><lastmod>${escapeXml(item.lastmod)}</lastmod>${links}</url>`;
}
export function buildSitemap(entries: readonly SitemapItem[]) {
  return sitemapOpen + entries.map(sitemapItem).join('') + sitemapClose;
}
export function buildSitemapIndex(urls: readonly string[]) {
  const items = urls.map((url) => `<sitemap><loc>${escapeXml(url)}</loc></sitemap>`).join('');
  return declaration + '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + items + '</sitemapindex>';
}
export function buildRss(channel: RssChannel) {
  const e = escapeXml;
  const items = channel.items.map((item) =>
    `<item><title>${e(item.title)}</title><link>${e(item.link)}</link>`
    + `<guid isPermaLink="false">${e(item.guid)}</guid>`
    + (item.pubDate ? `<pubDate>${e(item.pubDate)}</pubDate>` : '')
    + `<description>${e(item.description)}</description></item>`).join('');
  return declaration + `<rss version="2.0"><channel><title>${e(channel.title)}</title>`
    + `<description>${e(channel.description)}</description><link>${e(channel.link)}</link>`
    + `<language>${e(channel.locale)}</language>${items}</channel></rss>`;
}
