import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import {
  MAX_BUILDER_DOCUMENT_BYTES, type BuilderDocument, type BuilderNode,
} from '../packages/block-kit/src/document.ts';
import { createRealEstateModule } from '../examples/real-estate/index.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import type { DocumentRecord, NewDocument } from '../modules/builder/src/store.ts';
import { defineModule, type BuilderBlock, type HtmlCache } from '../packages/module-kit/src/index.ts';
import { createTestApp, origin } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

const catalogUrl = '/api/builder/catalog';
const documentsUrl = '/api/builder/documents';
const heading: BuilderNode = {
  id: '148edc46-a901-44b4-bdf8-01958cee47ac', type: 'builder/heading', version: 1, props: { text: 'Квартиры' },
};
const page: NewDocument = {
  kind: 'page', key: 'apartments', locale: 'ru', title: 'Квартиры', document: { schemaVersion: 1, roots: [heading] },
};

function fixture(store = new MemoryBuilderStore()) {
  return createTestApp({ locales: ['ru', 'ja'], modules: withBuilder([createRealEstateModule()], { store }) });
}

test('requires a builder permission before reading or mutating documents', async (t) => {
  const { app, login } = await fixture();
  t.after(() => app.close());
  const author = await login('author@zveno.local');
  const editor = await login('editor@zveno.local');

  const reads = [catalogUrl, documentsUrl, documentsUrl + '/1'];
  for (const url of reads) {
    assert.equal((await app.inject(url)).statusCode, 401);
    assert.equal((await app.inject({ url, headers: author.headers })).statusCode, 403);
  }
  const unauthenticated = await app.inject({
    method: 'POST', url: documentsUrl, headers: { origin }, payload: {},
  });
  assert.equal(unauthenticated.statusCode, 401, unauthenticated.body);
  const unauthorized = await app.inject({
    method: 'POST', url: documentsUrl, headers: author.headers, payload: {},
  });
  assert.equal(unauthorized.statusCode, 403, unauthorized.body);
  const noCsrf = await app.inject({
    method: 'POST', url: documentsUrl, headers: { origin, cookie: editor.headers.cookie }, payload: page,
  });
  assert.equal(noCsrf.statusCode, 403, noCsrf.body);

  const catalog = await app.inject({ url: catalogUrl, headers: editor.headers });
  assert.equal(catalog.statusCode, 200, catalog.body);
  const { blocks, locales, defaultLocale } = catalog.json();
  assert.deepEqual(blocks.map((block: { key: string }) => block.key).sort(), [
    'builder/button', 'builder/column', 'builder/columns', 'builder/heading', 'builder/section', 'builder/text',
    'real-estate/catalog', 'real-estate/filter', 'real-estate/gallery', 'real-estate/price',
  ]);
  assert.deepEqual(locales, ['ru', 'ja']);
  assert.equal(defaultLocale, 'ru');
  assert.doesNotMatch(catalog.body, /\.svelte|migrations|async load/);
});

test('publishes the selected revision and rejects concurrent and stale edits', async (t) => {
  const store = new MemoryBuilderStore();
  let htmlCache: HtmlCache | undefined;
  const cacheProbe = defineModule({
    name: 'cache-probe', version: '1',
    register(_app, context) {
      htmlCache = context.htmlCache;
    },
  });
  const { app, login } = await createTestApp({
    locales: ['ru', 'ja'], modules: withBuilder([cacheProbe], { store }), env: { htmlCache: true },
  });
  t.after(() => app.close());
  const editor = await login('editor@zveno.local');
  const admin = await login('admin@zveno.local');
  const create = (payload: NewDocument) => app.inject({
    method: 'POST', url: documentsUrl, headers: editor.headers, payload,
  });

  const created = await create(page);
  assert.equal(created.statusCode, 201, created.body);
  const initial: DocumentRecord = created.json();
  assert.deepEqual(initial, { ...page, id: 1, revision: 1, publishedRevision: null });
  assert.equal((await create(page)).statusCode, 409);
  assert.equal((await create({ ...page, locale: 'ja' })).statusCode, 201);

  const url = documentsUrl + '/' + initial.id;
  const cacheKey = { path: '/pages/ru/apartments', locale: 'ru', theme: 'default' };
  assert.ok(htmlCache);
  htmlCache.begin().set(cacheKey, 'До публикации');
  const publish = (headers: typeof admin.headers, expectedRevision: number) => app.inject({
    method: 'POST', url: url + '/publish', headers, payload: { expectedRevision },
  });
  assert.equal((await publish(editor.headers, 1)).statusCode, 403);
  const oversized = await app.inject({
    method: 'POST', url: url + '/publish', headers: { ...admin.headers, 'content-type': 'application/json' },
    payload: ' '.repeat(MAX_BUILDER_DOCUMENT_BYTES) + JSON.stringify({ expectedRevision: 1 }),
  });
  assert.equal(oversized.statusCode, 413, oversized.body);
  assert.equal(await store.published('page', page.key, page.locale), null);
  assert.equal(htmlCache.begin().get(cacheKey), 'До публикации');
  const published = await publish(admin.headers, 1);
  assert.equal(published.statusCode, 200, published.body);
  assert.deepEqual(published.json(), { ...initial, publishedRevision: 1 });
  assert.equal(htmlCache.begin().get(cacheKey), undefined);
  htmlCache.begin().set(cacheKey, initial.title);

  const save = (title: string) => app.inject({
    method: 'PUT', url: url + '/draft', headers: editor.headers,
    payload: { expectedRevision: 1, title, document: { ...page.document, roots: [] } },
  });
  const saves = await Promise.all([save('Черновик A'), save('Черновик Б')]);
  assert.deepEqual(saves.map((response) => response.statusCode).sort(), [200, 409]);
  const saved = saves.find((response) => response.statusCode === 200)!.json() as DocumentRecord;
  assert.equal(saved.revision, 2);
  assert.equal(saved.publishedRevision, 1);
  assert.equal((await publish(admin.headers, 1)).statusCode, 409);
  assert.equal(htmlCache.begin().get(cacheKey), initial.title);
  assert.deepEqual(await store.published('page', page.key, page.locale), { ...initial, publishedRevision: 1 });

  const current = await app.inject({ url, headers: editor.headers });
  assert.deepEqual(current.json(), saved);
  const list = await app.inject({ url: documentsUrl, headers: editor.headers });
  const { document: _document, ...summary } = saved;
  assert.deepEqual(list.json().documents.find(({ id }: { id: number }) => id === initial.id), summary);
  assert.equal((await app.inject({ url: documentsUrl + '/99', headers: editor.headers })).statusCode, 404);
  assert.equal((await app.inject({ url: documentsUrl + '/2147483648', headers: editor.headers })).statusCode, 400);
});

test('the API keeps unavailable targets and documents in a removed locale inaccessible', async (t) => {
  const store = new MemoryBuilderStore();
  const { app, login } = await fixture(store);
  t.after(() => app.close());
  const { headers, user } = await login('admin@zveno.local');
  const records = [
    await store.create({ ...page, kind: 'template', key: 'removed/property' }, user.id),
    await store.create({ ...page, kind: 'template', key: 'real-estate/property', locale: 'en' }, user.id),
    await store.create({ ...page, locale: 'en' }, user.id),
  ];
  const list = await app.inject({ url: documentsUrl, headers });
  assert.deepEqual(list.json(), { documents: [] });
  for (const record of records) {
    const url = documentsUrl + '/' + record.id;
    assert.equal((await app.inject({ url, headers })).statusCode, 404);
    assert.equal((await app.inject({
      method: 'PUT', url: url + '/draft', headers, payload: { expectedRevision: 1, title: page.title, document: page.document },
    })).statusCode, 404);
    assert.equal((await app.inject({
      method: 'POST', url: url + '/publish', headers, payload: { expectedRevision: 1 },
    })).statusCode, 404);
    assert.deepEqual(await store.get(record.id), record);
  }
});

test('validates document fields, syntax, form sizes and UTF-16 before writing', async (t) => {
  const store = new MemoryBuilderStore();
  const { app, login } = await fixture(store);
  t.after(() => app.close());
  const editor = await login('editor@zveno.local');
  const create = (patch: Record<string, unknown>) => app.inject({
    method: 'POST', url: documentsUrl, headers: editor.headers, payload: { ...page, ...patch },
  });
  const document = (patch: Partial<BuilderNode>) => ({ schemaVersion: 1, roots: [{ ...heading, ...patch }] });
  const invalidCases: Array<[Record<string, unknown>, string]> = [
    [{ kind: 'layout' }, 'kind'],
    [{ kind: 'template' }, 'key'],
    [{ key: 'a--b' }, 'key'],
    [{ key: 'a\n' }, 'key'],
    [{ key: 'x'.repeat(101) }, 'key'],
    [{ locale: 'en' }, 'locale'],
    [{ title: '   ' }, 'title'],
    [{ title: 'A\u0000B' }, 'title'],
    [{ title: 'A\uD800B' }, 'title'],
    [{ document: undefined }, 'document'],
    [{ document: { schemaVersion: 2, roots: [] } }, 'document.schemaVersion'],
    [{ document: document({ type: 'other/card' }) }, 'document.roots.0'],
    [{ document: document({ version: 2 }) }, 'document.roots.0'],
    [{ document: document({ props: { text: 10 } }) }, 'document.roots.0.props.text'],
    [{ document: document({ type: 'builder/button', props: { href: 'javascript:alert(1)' } }) }, 'document.roots.0.props.href'],
    [{ document: document({ type: 'real-estate/catalog', props: { limit: '1' } }) }, 'document.roots.0.props.limit'],
  ];
  for (const [patch, field] of invalidCases) {
    const response = await create(patch);
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().error.code, 'validation_failed');
    assert.ok(response.json().error.fields[field], field);
  }
  for (const bytes of [MAX_BUILDER_DOCUMENT_BYTES, 2 * 1024 * 1024]) {
    const oversized = await create({ document: document({ props: { text: 'x'.repeat(bytes) } }) });
    assert.equal(oversized.statusCode, 413, oversized.body);
    assert.equal(oversized.json().error.code, 'validation_failed');
  }
  const padded = ' '.repeat(MAX_BUILDER_DOCUMENT_BYTES) + JSON.stringify(page);
  const oversized = await app.inject({
    method: 'POST', url: documentsUrl, headers: { ...editor.headers, 'content-type': 'application/json' }, payload: padded,
  });
  assert.equal(oversized.statusCode, 413, oversized.body);
  assert.deepEqual(await store.list(), []);
  const valid = await create({ title: '  Привет 👋  ', key: 'a-b-' + 'x'.repeat(96), locale: 'ja' });
  assert.equal(valid.statusCode, 201, valid.body);
  assert.equal(valid.json().title, 'Привет 👋');
  const oversizedDraft = await app.inject({
    method: 'PUT', url: documentsUrl + '/' + valid.json().id + '/draft',
    headers: { ...editor.headers, 'content-type': 'application/json' },
    payload: ' '.repeat(MAX_BUILDER_DOCUMENT_BYTES) + JSON.stringify({
      expectedRevision: 1, title: page.title, document: page.document,
    }),
  });
  assert.equal(oversizedDraft.statusCode, 413, oversizedDraft.body);
});

test('keeps unchanged unavailable blocks in drafts and rejects edits and publication of them', async (t) => {
  const store = new MemoryBuilderStore();
  const { app, login } = await fixture(store);
  t.after(() => app.close());
  const admin = await login('admin@zveno.local');
  const unavailable = {
    ...heading, id: '9c73c9de-b3cd-43c6-bbf0-45ce3dbfda68', type: 'disabled/card',
    children: [{ ...heading, id: '9c73c9de-b3cd-43c6-bbf0-45ce3dbfda69', props: { text: '  Без изменений  ' } }],
  };
  const original = await store.create({ ...page, document: { schemaVersion: 1, roots: [unavailable, heading] } }, admin.user.id);
  const url = documentsUrl + '/' + original.id;
  const save = (expectedRevision: number, roots: BuilderNode[]) => {
    const document: BuilderDocument = { schemaVersion: 1, roots };
    return app.inject({
      method: 'PUT', url: url + '/draft', headers: admin.headers, payload: { expectedRevision, document, title: 'Новый черновик' },
    });
  };
  const changedHeading = { ...heading, props: { text: 'Квартиры и дома' } };
  const changed = await save(1, [changedHeading, unavailable]);
  assert.equal(changed.statusCode, 200, changed.body);
  assert.deepEqual(changed.json().document.roots, [changedHeading, unavailable]);
  const rejected = await save(2, [changedHeading, { ...unavailable, props: {} }]);
  assert.equal(rejected.statusCode, 400, rejected.body);
  assert.ok(rejected.json().error.fields['document.roots.1']);
  const publish = await app.inject({
    method: 'POST', url: url + '/publish', headers: admin.headers, payload: { expectedRevision: 2 },
  });
  assert.equal(publish.statusCode, 400, publish.body);
  assert.ok(publish.json().error.fields['document.roots.1']);
  assert.equal(await store.published(page.kind, page.key, page.locale), null);
  const removed = await save(2, [changedHeading]);
  assert.equal(removed.statusCode, 200, removed.body);
});

test('stores normalized current block versions on creation and draft saves', async (t) => {
  const store = new MemoryBuilderStore();
  const card: BuilderBlock = {
    name: 'card', label: 'Карточка', category: 'Основные', version: 2,
    fields: [{ type: 'text', name: 'headline', label: 'Заголовок', required: true }],
    migrations: { 1: ({ text }) => ({ headline: text }) },
  };
  const provider = defineModule({
    name: 'provider', version: '1', blocks: { card: resolve('modules/builder/blocks/Heading.svelte') },
    builder: { blocks: [card] },
  });
  const { app, login } = await createTestApp({ modules: withBuilder([provider], { store }) });
  t.after(() => app.close());
  const { headers } = await login('admin@zveno.local');
  const oldDocument = (text: string): BuilderDocument => ({
    schemaVersion: 1,
    roots: [{ ...heading, type: 'provider/card', props: { text, data: { private: true }, component: 'Card.svelte' } }],
  });
  const normalizedDocument = (headline: string): BuilderDocument => ({
    schemaVersion: 1,
    roots: [{ ...heading, type: 'provider/card', version: 2, props: { headline } }],
  });
  const future = { ...heading, id: crypto.randomUUID(), type: 'provider/card', version: 3 };
  const legacy = oldDocument('  Дом  ');
  legacy.roots.push(future);
  const stored = await store.create({ ...page, key: 'legacy', document: legacy }, 1);
  const opened = await app.inject({ url: documentsUrl + '/' + stored.id, headers });
  assert.equal(opened.statusCode, 200);
  assert.deepEqual(opened.json().document.roots, [...normalizedDocument('Дом').roots, future]);
  assert.deepEqual(await store.get(stored.id), stored);
  const created = await app.inject({
    method: 'POST', url: documentsUrl, headers, payload: { ...page, document: oldDocument('  Квартира  ') },
  });
  assert.equal(created.statusCode, 201, created.body);
  const initial: DocumentRecord = created.json();
  assert.deepEqual(initial.document, normalizedDocument('Квартира'));
  assert.deepEqual(await store.get(initial.id), initial);
  const url = documentsUrl + '/' + initial.id;
  const saved = await app.inject({
    method: 'PUT', url: url + '/draft', headers,
    payload: { expectedRevision: 1, title: page.title, document: oldDocument('  Дом  ') },
  });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json().document, normalizedDocument('Дом'));
  assert.deepEqual(await store.get(initial.id), saved.json());
  const published = await app.inject({
    method: 'POST', url: url + '/publish', headers, payload: { expectedRevision: 2 },
  });
  assert.equal(published.statusCode, 200, published.body);
  assert.deepEqual((await store.published(page.kind, page.key, page.locale))?.document, normalizedDocument('Дом'));
});
