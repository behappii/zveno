import assert from 'node:assert/strict';
import test from 'node:test';
import { defineBlock } from '../modules/cms/src/blocks/define.ts';
import {
  isSafeBlockUrl,
  normalizeProps,
  propsSchema,
  type BlockField,
} from '../modules/cms/src/blocks/fields.ts';

const fields: BlockField[] = [
  { name: 'title', label: 'Заголовок', type: 'text', required: true },
  { name: 'text', label: 'Текст', type: 'textarea' },
  { name: 'href', label: 'Ссылка', type: 'url' },
  { name: 'dark', label: 'Тёмный', type: 'boolean' },
  { name: 'variant', label: 'Вид', type: 'select', options: [{ value: 'dark', label: 'Тёмный' }] },
  { name: 'image', label: 'Картинка', type: 'image' },
  {
    name: 'items', label: 'Карточки', type: 'group', max: 2,
    fields: [{ name: 'title', label: 'Заголовок', type: 'text' }],
  },
];

test('url policy matches the theme', () => {
  for (const url of ['/blog', '#features', 'https://zveno.example', 'http://a.b/c']) {
    assert.equal(isSafeBlockUrl(url), true, url);
  }
  for (const url of ['javascript:alert(1)', '//evil.example', 'mailto:a@b.c', 'java\tscript:x', '', ' /x']) {
    assert.equal(isSafeBlockUrl(url), false, JSON.stringify(url));
  }
});

test('builds a strict schema from field descriptions', () => {
  const schema = propsSchema(fields);
  assert.equal(schema.safeParse({ title: 'Привет' }).success, true);
  assert.equal(schema.safeParse({
    title: 'Привет', text: 'Текст', href: '/blog', dark: true, variant: 'dark',
    image: { mediaId: 3, alt: 'Описание' }, items: [{ title: 'A' }, { title: 'B' }],
  }).success, true);
  const issues = (value: unknown) => {
    const result = schema.safeParse(value);
    assert.equal(result.success, false, JSON.stringify(value));
    return result.error!.issues.map((issue) => issue.path.join('.'));
  };
  assert.deepEqual(issues({}), ['title']);
  assert.deepEqual(issues({ title: 'x', extra: 1 }), ['']);
  assert.deepEqual(issues({ title: 'x', href: 'javascript:alert(1)' }), ['href']);
  assert.deepEqual(issues({ title: 'x', variant: 'light' }), ['variant']);
  assert.deepEqual(issues({ title: 'x', image: { mediaId: 0 } }), ['image.mediaId']);
  assert.deepEqual(issues({ title: 'x', image: { mediaId: 1, src: 'x' } }), ['image']);
  assert.deepEqual(issues({ title: 'x', items: [{}, {}, {}] }), ['items']);
  assert.deepEqual(issues({ title: 'x', items: [{ title: 1 }] }), ['items.0.title']);
  assert.deepEqual(issues({ title: 'x'.repeat(2001) }), ['title']);
});

test('drops empty optional values before validation', () => {
  assert.deepEqual(normalizeProps(fields, {
    title: 'Привет', text: '', href: '  ', variant: '', items: [{ title: '' }], image: null,
  }), { title: 'Привет', items: [{}] });
  // Обязательное пустое поле остаётся, чтобы схема сообщила об ошибке.
  assert.deepEqual(normalizeProps(fields, { title: '' }), { title: '' });
});

test('defineBlock validates names, versions and migrations', () => {
  const ok = defineBlock({ name: 'cta', label: 'Призыв', version: 2, fields, migrations: { 1: (p) => p } });
  assert.equal(ok.version, 2);
  assert.throws(() => defineBlock({ name: 'Bad', label: 'x', version: 1, fields: [] }), /Invalid block name/);
  assert.throws(() => defineBlock({ name: 'a', label: 'x', version: 0, fields: [] }), /version/);
  assert.throws(() => defineBlock({ name: 'a', label: 'x', version: 3, fields: [], migrations: { 1: (p) => p } }), /migration from version 2/);
  assert.throws(() => defineBlock({
    name: 'a', label: 'x', version: 1,
    fields: [{ name: 't', label: 'T', type: 'text' }, { name: 't', label: 'T', type: 'text' }],
  }), /Duplicate field/);
  assert.throws(() => defineBlock({
    name: 'a', label: 'x', version: 1,
    fields: [{ name: 's', label: 'S', type: 'select', options: [] }],
  }), /options/);
});

test('drops an empty optional group but keeps a required one', () => {
  assert.deepEqual(normalizeProps(fields, { title: 'x', items: [] }), { title: 'x' });
  const required: BlockField[] = [{
    name: 'items', label: 'Карточки', type: 'group', required: true, min: 1,
    fields: [{ name: 'title', label: 'Заголовок', type: 'text' }],
  }];
  assert.deepEqual(normalizeProps(required, { items: [] }), { items: [] });
});

test('removes an empty image alt and keeps the rest of the image value', () => {
  assert.deepEqual(normalizeProps(fields, { title: 'x', image: { mediaId: 3, alt: '  ' } }), {
    title: 'x', image: { mediaId: 3 },
  });
  assert.deepEqual(normalizeProps(fields, { title: 'x', image: { mediaId: 3, alt: 'Фото' } }), {
    title: 'x', image: { mediaId: 3, alt: 'Фото' },
  });
});

test('keeps unknown keys even when empty so the schema rejects them', () => {
  const normalized = normalizeProps(fields, { title: 'x', extra: '' });
  assert.deepEqual(normalized, { title: 'x', extra: '' });
  assert.equal(propsSchema(fields).safeParse(normalized).success, false);
});

test('keeps __proto__ as an own key and the schema rejects it', () => {
  const raw = JSON.parse('{"title":"x","__proto__":{"polluted":true}}');
  const normalized = normalizeProps(fields, raw);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, '__proto__'), true);
  assert.equal(propsSchema(fields).safeParse(normalized).success, false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
