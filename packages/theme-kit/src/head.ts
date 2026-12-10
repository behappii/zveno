import { parseFragment, serialize } from 'parse5';
export type SeoMetadata = { title: string; description: string; canonical: string; noindex: boolean; image?: string; alternates: readonly { locale: string; href: string; }[]; };
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function clean(head: string, preview: boolean) {
  const fragment = parseFragment(head);
  fragment.childNodes = fragment.childNodes.filter(node => {
    if(!('tagName' in node)) return true;
    const attrs = new Map(node.attrs.map(a => [a.name.toLowerCase(), a.value.toLowerCase()]));
    const rel = (attrs.get('rel') ?? '').split(/\s+/);
    if(node.tagName === 'title') return preview;
    if(node.tagName === 'meta') { const name = attrs.get('name') ?? ''; const prop = attrs.get('property') ?? ''; return !(name === 'robots' || (!preview && name === 'description') || name.startsWith('og:') || prop.startsWith('og:')); }
    if(node.tagName === 'link') return !(rel.includes('canonical') || (rel.includes('alternate') && attrs.has('hreflang')) || (preview && /^(application|text)\/(rss|atom)\+xml(?:\s*;|$)/.test(attrs.get('type') ?? '')));
    return true;
  });
  return serialize(fragment);
}
export function composeHead(head: string, seo: SeoMetadata) {
  return clean(head, false) + `<title>${esc(seo.title)}</title><meta name="description" content="${esc(seo.description)}"><link rel="canonical" href="${esc(seo.canonical)}"><meta name="robots" content="${seo.noindex ? 'noindex' : 'index'}, follow"><meta property="og:title" content="${esc(seo.title)}"><meta property="og:description" content="${esc(seo.description)}"><meta property="og:url" content="${esc(seo.canonical)}">` + (seo.image ? `<meta property="og:image" content="${esc(seo.image)}">` : '') + seo.alternates.map(a => `<link rel="alternate" hreflang="${esc(a.locale)}" href="${esc(a.href)}">`).join('');
}
export function stripPublicSeoHead(head: string) { return clean(head, true) + '<meta name="robots" content="noindex, nofollow">'; }
