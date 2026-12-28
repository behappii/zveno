import assert from 'node:assert/strict';
import test from 'node:test';
import { cmsBlocks } from '../modules/cms/src/blocks/definitions.ts';
import { createBlockRegistry } from '../modules/cms/src/blocks/registry.ts';
import { isSafeRichTextHref, richTextSchema, validateRichText } from '../modules/cms/src/blocks/rich-text.ts';
import { publicFixtures } from '../modules/cms/src/public-fixtures.ts';

const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const doc = (...content: unknown[]) => ({ type: 'doc', content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });

test('accepts every rich text of the demo content', () => {
  const registry = createBlockRegistry(cmsBlocks, { richText: richTextSchema });
  for (const entry of publicFixtures('ru')) {
    assert.deepEqual(registry.validate(entry.blocks).errors, {}, `${entry.slug} ${entry.locale}`);
  }
});

test('accepts the supported nodes and marks', () => {
  assert.deepEqual(validateRichText(doc(
    { type: 'heading', attrs: { level: 2 }, content: [text('Раздел')] },
    p(text('жирный', [{ type: 'bold' }]), text(' курсив', [{ type: 'italic' }]), { type: 'hardBreak' },
      text('ссылка', [{ type: 'link', attrs: { href: 'https://zveno.example' } }]),
      text('почта', [{ type: 'link', attrs: { href: 'mailto:hi@zveno.example' } }])),
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('a'))] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [p(text('b'))] }] },
    { type: 'blockquote', content: [p(text('цитата'))] },
    { type: 'definitionList', content: [{ type: 'doc', content: [
      { type: 'definitionTerm', content: [text('Ядро')] },
      { type: 'definitionDescription', content: [text('Node.js')] },
    ] }] },
  )), { ok: true });
});

test('rejects dangerous or unknown structures with a path', () => {
  const reject = (value: unknown) => {
    const result = validateRichText(value);
    assert.equal(result.ok, false, JSON.stringify(value).slice(0, 120));
    return result.ok ? '' : result.path;
  };
  assert.equal(reject(doc(p(text('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])))), 'content.0.content.0.marks.0.attrs.href');
  assert.equal(reject(doc(p(text('x', [{ type: 'link', attrs: { href: 'java\tscript:alert(1)' } }])))), 'content.0.content.0.marks.0.attrs.href');
  assert.equal(reject(doc({ type: 'image', attrs: { src: 'x' } })), 'content.0.type');
  assert.equal(reject(doc({ type: 'heading', attrs: { level: 1 }, content: [text('x')] })), 'content.0.attrs.level');
  assert.equal(reject(doc(p(text('x', [{ type: 'underline' }])))), 'content.0.content.0.marks.0.type');
  assert.equal(reject(doc(p(text('x', [{ type: 'link', attrs: { href: '/a', target: '_blank' } }])))), 'content.0.content.0.marks.0.attrs');
  assert.equal(reject(doc({ type: 'paragraph', attrs: { class: 'x' }, content: [] })), 'content.0.attrs');
  assert.equal(reject(doc(p({ type: 'text', text: 'x', onclick: 'y' }))), 'content.0.content.0');
  assert.equal(reject({ type: 'paragraph' }), 'type');
  assert.equal(reject(doc(p(text('x'.repeat(10001))))), 'content.0.content.0.text');
  let deep: unknown = text('x');
  for (let i = 0; i < 40; i++) deep = { type: 'blockquote', content: [deep] };
  assert.notEqual(reject(doc(deep)), '');
  assert.notEqual(reject(doc(...Array.from({ length: 5001 }, () => p()))), '');
});

test('a hostile deeply nested tree is rejected without overflowing the stack', () => {
  let deep: unknown = text('x');
  for (let i = 0; i < 10000; i++) deep = { type: 'blockquote', content: [deep] };
  assert.equal(validateRichText(doc(deep)).ok, false);
  assert.equal(validateRichText(doc({ type: 'definitionList', content: [{ type: 'definitionRow', content: [] }] })).ok, false);
  assert.deepEqual(validateRichText({ type: 'doc' }), { ok: true });
});

test('accepts the legacy stored shapes but not a mix', () => {
  assert.deepEqual(validateRichText(doc({ type: 'doc', content: [p(text('a'))] })), { ok: true });
  assert.deepEqual(validateRichText(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [text('a', [{ type: 'bold' }])] }] })), { ok: true });
  assert.deepEqual(validateRichText(doc({ type: 'blockquote', content: [text('a'), { type: 'hardBreak' }] })), { ok: true });
  const mixed = validateRichText(doc({ type: 'bulletList', content: [{ type: 'listItem', content: [text('a'), p(text('b'))] }] }));
  assert.equal(mixed.ok, false);
  assert.equal(mixed.ok ? '' : mixed.path, 'content.0.content.0.content.1.type');
});

test('rejects hostile or malformed shapes', () => {
  const bad = (value: unknown, path?: string) => {
    const result = validateRichText(value);
    assert.equal(result.ok, false, JSON.stringify(value).slice(0, 100));
    if (path !== undefined) assert.equal(result.ok ? '' : result.path, path);
  };
  bad(JSON.parse('{"type":"doc","__proto__":{"x":1}}'), '');
  bad(JSON.parse('{"type":"doc","constructor":{"x":1}}'), '');
  bad(doc(JSON.parse('{"type":"paragraph","__proto__":{"x":1}}')), 'content.0');
  bad(doc(p({ type: 'text', text: 5 })), 'content.0.content.0.text');
  for (const href of ['JavaScript:alert(1)', ' /a', '\n/a', '//evil', '&#106;avascript:alert(1)', 'https://a.b ']) {
    bad(doc(p(text('x', [{ type: 'link', attrs: { href } }]))), 'content.0.content.0.marks.0.attrs.href');
  }
  const started = performance.now();
  bad(doc(...Array.from({ length: 100000 }, () => p())));
  assert.ok(performance.now() - started < 100, 'oversized sibling list is rejected quickly');
  bad(doc({ type: 'definitionList', content: [p()] }), 'content.0.content.0.type');
  bad(doc({ type: 'heading', attrs: { level: 4 }, content: [] }), 'content.0.attrs.level');
  bad(doc({ type: 'heading', attrs: { level: '2' }, content: [] }), 'content.0.attrs.level');
  bad(doc(p(text('x', [{ type: 'bold' }, { type: 'bold' }]))), 'content.0.content.0.marks.1.type');
  bad(doc(p(text('x', [{ type: 'bold' }, { type: 'italic' }, { type: 'link', attrs: { href: '/a' } }, { type: 'bold' }]))), 'content.0.content.0.marks');
});

test('link policy', () => {
  for (const href of ['https://a.b', '/blog', '#x', 'mailto:a@b.c']) assert.equal(isSafeRichTextHref(href), true, href);
  for (const href of ['javascript:x', 'data:text/html,x', '//evil', 'mailto:', 'MAILTO:a@b.c\n']) assert.equal(isSafeRichTextHref(href), false, href);
});
