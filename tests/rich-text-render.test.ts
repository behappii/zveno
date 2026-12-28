import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { isSafeMailto, safeLinkUrl } from '../packages/theme-kit/src/index.ts';
import { isSafeRichTextHref, validateRichText } from '../modules/cms/src/blocks/rich-text.ts';

const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });

async function renderDoc(doc: unknown) {
  const theme = await loadTheme('default', defaultManifest.version, 'dist/themes');
  const result = await theme.render('cms/page', {
    entry: {
      id: 1, type: 'page', locale: 'ru', translationGroup: 'g', slug: 'p', status: 'published', title: 'P',
      data: {}, blocks: [{ type: 'rich-text', version: 1, props: { doc } }],
    },
    site: { name: 'Zveno', locales: ['ru'], defaultLocale: 'ru' },
    settings: {}, locale: 'ru', assetBase: theme.assetBase, translations: [], blockVersions: { 'rich-text': 1 },
  });
  return result.body;
}

test('server and renderer agree on link policy', () => {
  const table: Array<[string, boolean]> = [
    ['mailto:a@b.c', true], ['https://a.b', true], ['/blog', true], ['#x', true],
    ['MAILTO:a@b.c\n', false], ['mailto:a b@c', false], ['mailto:\u0000@x', false], ['mailto:', false],
    ['mailto:a@b@c', false], ['javascript:alert(1)', false], [' JavaScript:alert(1)', false],
    ['JavaScript:alert(1)', false], ['//evil', false], ['&#106;avascript:alert(1)', false], [' /a', false], ['\n/a', false],
  ];
  for (const [href, ok] of table) {
    assert.equal(isSafeRichTextHref(href), ok, `server ${JSON.stringify(href)}`);
    assert.equal(safeLinkUrl(href, '') !== '', ok, `theme-kit ${JSON.stringify(href)}`);
  }
  assert.equal(isSafeMailto('mailto:a@b.c'), true);
});

test('renders mailto links and every node of a 5000-node document', async () => {
  const html = await renderDoc({ type: 'doc', content: [
    { type: 'paragraph', content: [text('почта', [{ type: 'link', attrs: { href: 'mailto:hi@zveno.example' } }])] },
    ...Array.from({ length: 4998 }, (_, i) => ({ type: 'paragraph', content: [text(`n${i}`)] })),
  ] });
  assert.match(html, /<a href="mailto:hi@zveno\.example">/);
  assert.ok(html.includes('n4997'), 'last node rendered');
});

test('renders a tree of maximal accepted depth down to the deepest text', async () => {
  // doc is depth 0; 15 bulletList/listItem pairs put the paragraph at 31 and the text leaf at the limit, 32.
  const nest = (pairs: number) => {
    let deep: unknown = { type: 'paragraph', content: [text('DEEPEST')] };
    for (let i = 0; i < pairs; i++) deep = { type: 'bulletList', content: [{ type: 'listItem', content: [deep] }] };
    return { type: 'doc', content: [deep] };
  };
  const tree = nest(15);
  assert.deepEqual(validateRichText(tree), { ok: true });
  assert.ok((await renderDoc(tree)).includes('DEEPEST'));
  assert.equal(validateRichText(nest(16)).ok, false);
});

test('renders all three marks of a text node', async () => {
  const marks = [{ type: 'bold' }, { type: 'italic' }, { type: 'link', attrs: { href: '/a' } }];
  const html = await renderDoc({ type: 'doc', content: [{ type: 'paragraph', content: [text('M', marks)] }] });
  assert.match(html.replaceAll(/<!--.*?-->/g, ''), /<strong><em><a href="\/a">M<\/a><\/em><\/strong>/);
});
