import assert from 'node:assert/strict';
import test from 'node:test';
import { withBuilder } from '../modules/builder/src/index.ts';
import { MemoryEntryStore } from '../modules/cms/src/entries/store.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';
import { createTestApp, origin } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';
import { fromCanvas, toCanvas } from '../modules/cms/src/builder-adapter.ts';
import { editorial } from '../modules/cms/src/editorial.ts';
import { cmsBlocks } from '../modules/cms/src/blocks/definitions.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { collectBlocks, createCatalogRegistry } from '../packages/block-kit/src/catalog.ts';
import type { StoredBlock } from '../packages/block-kit/src/registry.ts';

const original: StoredBlock[] = [
  { type: 'hero', version: 1, props: { title: 'Главная' } },
  { type: 'cards', version: 1, props: { items: [{ text: 'Первая' }] } },
  { type: 'cta', version: 1, props: { href: '#top', label: 'Наверх' } },
  { type: 'code', version: 1, props: { code: '<example>' } },
  { type: 'image', version: 2, props: { image: { mediaId: 3, alt: 'Фото' } } },
  { type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [{ type: 'paragraph' }] } } },
  { type: 'custom', version: 1, props: { position: [1, 2] } },
  { type: 'hero', version: 42, props: { future: { nested: true } } },
  { type: 'code', version: 1, props: { code: '<example>' } },
];

test('the CMS canvas preserves all versions, custom types and duplicate blocks with session-local IDs', () => {
  const document = toCanvas(original);
  assert.equal(document.schemaVersion, 1);
  assert.deepEqual(document.roots.map(({ type }) => type), original.map(({ type }) => 'cms/' + type));
  assert.equal(new Set(document.roots.map(({ id }) => id)).size, original.length);
  assert.notEqual(document.roots[0].id, toCanvas(original).roots[0].id);
  assert.deepEqual(fromCanvas(document), original);
  document.roots[0].props.title = 'Правка';
  assert.equal(original[0].props.title, 'Главная');
  assert.deepEqual(fromCanvas(document).slice(1), original.slice(1));
});

test('the CMS adapter cannot silently discard nested blocks, styling or another module’s namespace', () => {
  const doc = toCanvas(original);
  for (const patch of [
    { type: 'builder/heading' }, { children: [doc.roots[1]] }, { style: { align: 'center' as const } },
  ]) {
    assert.throws(() => fromCanvas({ ...doc, roots: [{ ...doc.roots[0], ...patch }] }), /CMS/);
  }
  assert.throws(() => fromCanvas({ ...doc, schemaVersion: 2 as 1 }), /CMS/);
});

test('CMS offers only configured component-backed definitions, including migrations and strict rich text', () => {
  const catalog = collectBlocks([createCmsModule()]);
  assert.deepEqual([...catalog.keys()], cmsBlocks.map(({ name }) => 'cms/' + name));
  const registry = createCatalogRegistry(catalog);
  assert.equal(registry.upgrade({ type: 'cms/image', version: 1, props: {} }).block.version, 2);
  assert.deepEqual(registry.validate([{ ...original[5], type: 'cms/rich-text' }]).errors, {});
  const bad = { type: 'cms/rich-text', version: 1, props: { doc: { type: 'doc', html: '<script>' } } };
  assert.ok(Object.keys(registry.validate([bad]).errors).length);
  const fields = [{ name: 'custom', type: 'text', label: 'Поле' }] as const;
  const cms = createCmsModule({ blocks: [
    { name: 'hero', version: 1, label: 'Обложка', fields },
    { name: 'custom', version: 1, label: 'Карта', fields: [] },
  ] });
  assert.deepEqual([...collectBlocks([cms]).keys()], ['cms/hero']);
  assert.deepEqual(collectBlocks([cms]).get('cms/hero')?.fields, fields);
});

test('the common controls accept the same CMS image, group and rich text fields as the visual editor', async () => {
  const { editableField } = await import('../modules/builder/admin/pages.ts');
  for (const { fields } of cmsBlocks) {
    for (const field of fields) assert.ok(editableField(field.type), field.type);
  }
  const { fromEditorDoc, toEditorDoc } = await import('../packages/admin/src/kit/rich-text/convert.ts');
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст' }] }] };
  assert.deepEqual(fromEditorDoc(toEditorDoc(doc)), doc);
});

test('the CMS editor works standalone and does not replace a module’s own editor', () => {
  const cms = createCmsModule();
  const component = (owner: ModuleDefinition) => owner.admin?.pages.find(({ path }) => path === 'pages/:id')?.component;
  assert.equal(component(withBuilder([cms])[0]), component(cms));
  assert.match(component(cms)!, /\/EditorialEntryPage\.svelte$/);
  const extended = createCmsModule({ entryExtension: {
    editorComponent: '/module/Entry.svelte', admin: { menu: [], pages: [] },
    permissions: [], contentTypes: [], taxonomies: [], registerRoutes() {},
    public: { registerRoutes() {}, archive: async () => ({ head: '', body: '' }), navigation: async () => undefined },
  } });
  assert.equal(component(withBuilder([extended])[0]), '/module/Entry.svelte');
});

function previewModule(cms: ReturnType<typeof createCmsModule>): ModuleDefinition {
  // The public hook checks for existing reserved page addresses at startup.
  const db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
  return { ...cms, public: (app, context) => cms.public(app, { ...context, db }) };
}

test('an extension reusing the built-in editor retains standalone routes and the canvas API', async (t) => {
  const post = editorial.contentTypes.find(type => type.name === 'post')!;
  const cms = createCmsModule({ entryExtension: { ...editorial, taxonomies: [], contentTypes: [
    { ...post, fields: [...post.fields, { name: 'rating', type: 'number', label: 'Рейтинг' }] },
  ] } });
  assert.equal(cms.admin?.pages.find(page => page.path === 'pages/new')?.standalone, true);
  const { app, login } = await createTestApp({
    modules: [previewModule(cms)],
    public: { assetBase: '/theme', render: () => ({ head: '', body: 'preview' }) },
  });
  t.after(() => app.close());
  const { headers } = await login('author@zveno.local');
  assert.equal((await app.inject({ url: '/api/cms/canvas', headers })).statusCode, 200);
  const preview = await app.inject({
    method: 'POST', url: '/api/cms/preview/post', headers,
    payload: { locale: 'ru', title: 'Отзыв', data: { rating: 5 }, document: toCanvas([]) },
  });
  assert.equal(preview.statusCode, 200, preview.body);
});

test('a restricted CMS catalog opens posts on the canvas and keeps custom fields editable', async (t) => {
  const cms = createCmsModule({ blocks: [
    { name: 'custom', version: 1, label: 'Карта', fields: [{ name: 'name', type: 'text', label: 'Поле' }] },
  ] });
  const { app, login } = await createTestApp({ modules: [cms] });
  t.after(() => app.close());
  const { headers } = await login('author@zveno.local');
  const types = (await app.inject({ url: '/api/cms/types', headers })).json();
  assert.equal(types.postEditor, 'canvas');
  const catalog = (await app.inject({ url: '/api/cms/canvas', headers })).json();
  assert.deepEqual(catalog.blocks.map((item: { key: string }) => item.key), ['cms/custom']);
  assert.equal(catalog.blocks[0].fields[0].name, 'name');
});

test('the built-in CMS previews posts with their own fields, locale and template', async (t) => {
  const entries = new MemoryEntryStore();
  const cms = createCmsModule({ entryStore: entries });
  const rendered: TemplateProps[] = [];
  const { app, login } = await createTestApp({
    modules: [previewModule(cms)],
    public: {
      assetBase: '/theme',
      render(template, input) {
        assert.equal(template, 'cms/post');
        rendered.push(input as TemplateProps);
        return { head: '', body: 'preview' };
      },
    },
  });
  t.after(() => app.close());
  const { headers } = await login('author@zveno.local');
  const types = (await app.inject({ url: '/api/cms/types', headers })).json();
  assert.deepEqual(types.types.map((type: { name: string }) => type.name), ['page', 'post']);
  assert.deepEqual(types.locales, ['ru', 'en']);
  assert.deepEqual(types.taxonomies.map((term: { name: string }) => term.name), ['category', 'tag']);
  const create = await app.inject({
    method: 'POST', url: '/api/cms/entries', headers,
    payload: { type: 'post', title: 'Journal', slug: 'issue', locale: 'en', data: { excerpt: 'Saved' }, blocks: [original[0]] },
  });
  assert.equal(create.statusCode, 201, create.body);
  const post = create.json();
  assert.equal(post.publicPath, '/en/blog/issue');
  const preview = (data: Record<string, unknown>) => app.inject({
    method: 'POST', url: '/api/cms/entries/' + post.id + '/preview', headers,
    payload: { title: 'Preview', data, document: toCanvas(post.blocks) },
  });
  assert.equal((await preview({ subtitle: 'Page only' })).statusCode, 400);
  const result = await preview({ kind: ' Article ', excerpt: 'Unsaved' });
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(rendered[0].locale, 'en');
  assert.equal(rendered[0].site.archiveEnabled, true);
  assert.deepEqual(rendered[0].entry?.data, { kind: 'Article', excerpt: 'Unsaved' });
  assert.deepEqual((await entries.findById(post.id))?.data, { excerpt: 'Saved' });
});

test('authors preview only their own drafts through CMS and never write a builder document', async (t) => {
  const entries = new MemoryEntryStore();
  const documents = new MemoryBuilderStore();
  const cms = createCmsModule({ entryStore: entries });
  const rendered: TemplateProps[] = [];
  const { app, login } = await createTestApp({
    modules: withBuilder([previewModule(cms)], { store: documents }),
    public: {
      assetBase: '/theme',
      render(template, input) {
        assert.equal(template, 'cms/page');
        rendered.push(input as TemplateProps);
        return { head: '', body: 'preview' };
      },
    },
  });
  t.after(() => app.close());
  const author = await login('author@zveno.local');
  const other = await login('author2@zveno.local');
  const editor = await login('editor@zveno.local');
  const create = await app.inject({
    method: 'POST', url: '/api/cms/entries', headers: author.headers,
    payload: { type: 'page', title: 'Страница', slug: 'home', data: { subtitle: 'Сохранено' }, locale: 'ru', blocks: [original[0], original[7]] },
  });
  assert.equal(create.statusCode, 201, create.body);
  const entry = create.json();
  const before = await entries.findById(entry.id);
  const document = toCanvas(entry.blocks);
  document.roots[0].props.title = 'Новое название';
  const url = '/api/cms/entries/' + entry.id;
  const preview = (headers: Record<string, string>, doc: unknown = document, fields: Record<string, unknown> = {}) => app.inject({
    method: 'POST', url: url + '/preview', headers, payload: { title: 'Изменено', document: doc, ...fields },
  });
  const catalog = await app.inject({ url: '/api/cms/canvas', headers: author.headers });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.deepEqual(catalog.json().blocks.map(({ key }: { key: string }) => key), cmsBlocks.map(({ name }) => 'cms/' + name));
  assert.equal((await preview(other.headers)).statusCode, 404);
  assert.equal((await preview({ origin, cookie: author.headers.cookie })).statusCode, 403);
  const unsafe = toCanvas([{ type: 'rich-text', version: 1, props: { doc: { type: 'doc', html: '<script>' } } }]);
  assert.equal((await preview(author.headers, unsafe)).statusCode, 400);
  const invalid = (patch: Record<string, unknown>) => ({ ...document, roots: [{ ...document.roots[0], ...patch }] });
  for (const patch of [{ style: {} }, { children: [] }, { type: 'builder/heading' }, { version: 42, props: { changed: true } }]) {
    assert.equal((await preview(author.headers, invalid(patch))).statusCode, 400);
  }
  assert.equal(rendered.length, 0);
  const result = await preview(author.headers, document, { slug: 'about', data: { subtitle: ' Новый текст ' } });
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(rendered[0].entry?.slug, 'about');
  assert.deepEqual(rendered[0].entry?.data, { subtitle: 'Новый текст' });
  for (const fields of [
    { slug: 'admin' }, { slug: 'a/b' }, { data: { subtitle: 123 } }, { data: { html: '<script>' } },
  ]) {
    assert.equal((await preview(author.headers, document, fields)).statusCode, 400);
  }
  assert.equal(rendered.length, 1);
  assert.equal((await preview(author.headers, document, { data: {} })).statusCode, 200);
  assert.deepEqual(rendered[1].entry?.data, {});
  assert.equal(rendered[1].entry?.slug, 'home');
  assert.match(result.headers['cache-control']!, /private, no-store/);
  assert.match(result.json().html, /preview/);
  assert.equal(rendered[0].entry?.title, 'Изменено');
  assert.equal(rendered[0].entry?.blocks[0].props.title, 'Новое название');
  assert.deepEqual(rendered[0].entry?.blocks[0], { ...fromCanvas(document)[0], previewId: document.roots[0].id });
  assert.deepEqual(await entries.findById(entry.id), before);
  for (const target of ['/api/builder/documents', '/api/builder/documents/1/preview']) {
    assert.equal((await app.inject({ method: 'POST', url: target, headers: author.headers, payload: { document } })).statusCode, 403);
  }
  const patch = () => app.inject({
    method: 'PATCH', url, headers: author.headers, payload: { blocks: fromCanvas(document), expectedUpdatedAt: entry.updatedAt },
  });
  const saved = await patch();
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json().blocks, fromCanvas(document));
  assert.equal((await patch()).statusCode, 409);
  const publish = (headers: Record<string, string>) => app.inject({
    method: 'POST', url: url + '/publish', headers, payload: { expectedUpdatedAt: saved.json().updatedAt },
  });
  assert.equal((await publish(author.headers)).statusCode, 403);
  assert.equal((await publish(editor.headers)).statusCode, 200);
  assert.equal((await preview(author.headers)).statusCode, 404);
  assert.equal((await preview(editor.headers)).statusCode, 200);
  assert.deepEqual(await documents.list(), []);
});

test('visual edits update the same flat list immediately and preserve opaque neighbours through undo', async () => {
  const { createCanvasSession } = await import('../modules/cms/admin/lib/canvas.ts');
  const catalog = collectBlocks([createCmsModule()]);
  let blocks = original;
  const editor = createCanvasSession(blocks, catalog, (next) => { blocks = next; });
  const { roots } = editor.history.document;
  assert.equal(editor.command({ kind: 'style', id: roots[0].id, style: { tone: 'muted' } }), false);
  assert.equal(editor.command({ kind: 'move', id: roots[0].id, parentId: roots[2].id }), false);
  assert.equal(editor.command({ kind: 'remove', id: roots[7].id }), false);
  assert.equal(editor.command({ kind: 'update', id: roots[7].id, props: { changed: true } }), false);
  assert.equal(editor.command({ kind: 'insert', node: { ...roots[0], type: 'builder/text', id: crypto.randomUUID() } }), false);
  assert.equal(editor.history.past.length, 0);
  assert.ok(editor.command({ kind: 'update', id: roots[0].id, props: { title: 'Визуально' } }));
  assert.equal(blocks[0].props.title, 'Визуально');
  assert.deepEqual(blocks.slice(1), original.slice(1));
  assert.ok(editor.command({ kind: 'move', id: roots[0].id }));
  assert.equal(blocks.at(-1)?.props.title, 'Визуально');
  editor.undo();
  editor.undo();
  assert.deepEqual(blocks, original);
  editor.redo();
  assert.equal(blocks[0].props.title, 'Визуально');
});
