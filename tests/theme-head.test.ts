import assert from 'node:assert/strict';
import test from 'node:test';

const metadata = { title: '&<" </title><script>evil</script>', description: 'Description &<"', canonical: 'https://example.test/blog/post', noindex: false,
  image: 'https://cdn.example.test/image.webp', alternates: [{ locale: 'ru', href: 'https://example.test/blog/post' }, { locale: 'en', href: 'https://example.test/en/blog/post' }] };
const oldHead = '<meta charset="utf-8"><META NAME="Description" content="old"><title>Old</title><title>Duplicate</title><meta name="robots" content="noindex"><meta property="og:title" content="old"><meta name="og:image" content="old"><LINK REL="canonical" HREF="https://evil.test"><link rel="alternate other" hreflang="ru" href="old"><link rel="stylesheet" href="theme.css"><meta name="viewport" content="width=device-width"><meta name="author" content="Author"><link rel="alternate" type="application/rss+xml" href="/rss.xml"><style>.a::after{content:"<title>"}</style>';
async function nodes(source: string) {
  const { parse } = await import('parse5');
  const doc = parse(`<html><head>${source}</head><body></body></html>`);
  const html = doc.childNodes.find((node) => node.nodeName === 'html') as import('parse5').DefaultTreeAdapterTypes.Element;
  const head = html.childNodes.find((node) => node.nodeName === 'head') as import('parse5').DefaultTreeAdapterTypes.Element;
  return head.childNodes.filter((node): node is import('parse5').DefaultTreeAdapterTypes.Element => 'tagName' in node);
}
const attr = (node: { attrs: { name: string; value: string }[] }, name: string) => node.attrs.find((a) => a.name === name)?.value;

test('head composer replaces controlled old ZIP tags while preserving unrelated head and safe text', async () => {
  const { composeHead } = await import('../packages/theme-kit/src/head.ts');
  const result = composeHead(oldHead, metadata); const all = await nodes(result);
  assert.equal(all.filter((n) => n.tagName === 'title').length, 1);
  assert.equal(all.filter((n) => n.tagName === 'script').length, 0);
  assert.equal(all.filter((n) => attr(n, 'rel') === 'canonical').length, 1);
  assert.equal(attr(all.find((n) => attr(n, 'rel') === 'canonical')!, 'href'), metadata.canonical);
  for (const name of ['description', 'robots']) assert.equal(all.filter((n) => attr(n, 'name') === name).length, 1);
  assert.equal(attr(all.find((n) => attr(n, 'name') === 'robots')!, 'content'), 'index, follow');
  assert.deepEqual(all.filter((n) => attr(n, 'hreflang')).map((n) => attr(n, 'hreflang')), ['ru', 'en']);
  for (const property of ['og:title', 'og:description', 'og:url', 'og:image']) assert.equal(all.filter((n) => attr(n, 'property') === property).length, 1);
  assert.ok(all.some((n) => attr(n, 'rel') === 'stylesheet' && attr(n, 'href') === 'theme.css'));
  assert.ok(all.some((n) => attr(n, 'charset') === 'utf-8'));
  assert.ok(all.some((n) => attr(n, 'name') === 'author'));
  assert.ok(all.some((n) => attr(n, 'name') === 'viewport'));
  assert.ok(all.some((n) => attr(n, 'type') === 'application/rss+xml'));
  assert.ok(all.some((n) => n.tagName === 'style'));
  assert.equal(composeHead(result, metadata), result);
  const hidden = await nodes(composeHead(oldHead, { ...metadata, noindex: true, alternates: [], image: undefined }));
  assert.equal(attr(hidden.find((n) => attr(n, 'name') === 'robots')!, 'content'), 'noindex, follow');
  assert.ok(!hidden.some((n) => attr(n, 'hreflang') || attr(n, 'property') === 'og:image'));
});

test('preview parser strips canonical OG hreflang feed discovery and overriding robots', async () => {
  const { stripPublicSeoHead } = await import('../packages/theme-kit/src/head.ts');
  const all = await nodes(stripPublicSeoHead(oldHead));
  assert.equal(all.filter((n) => attr(n, 'name') === 'robots').length, 1);
  assert.equal(attr(all.find((n) => attr(n, 'name') === 'robots')!, 'content'), 'noindex, nofollow');
  assert.ok(!all.some((n) => attr(n, 'rel') === 'canonical' || attr(n, 'hreflang') || attr(n, 'property')?.startsWith('og:') || attr(n, 'name')?.startsWith('og:') || attr(n, 'type') === 'application/rss+xml'));
  assert.ok(all.some((n) => attr(n, 'rel') === 'stylesheet'));
});
