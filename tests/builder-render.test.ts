import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { parse, serialize, type DefaultTreeAdapterTypes as HtmlTree } from 'parse5';
import { createRealEstateModule } from '../examples/real-estate/index.ts';
import type { Property } from '../examples/real-estate/data.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { renderDocument } from '../modules/builder/src/render.ts';
import type { NewDocument } from '../modules/builder/src/store.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import type { BuilderBlock, Catalog } from '../packages/block-kit/src/catalog.ts';
import { MAX_BUILDER_DOCUMENT_BYTES, type BuilderNode } from '../packages/block-kit/src/document.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { createTestApp, origin } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

const publicUrl = '/pages/ru/apartments';
const previewUrl = (id: number) => `/api/builder/documents/${id}/preview`;
const heading: BuilderNode = {
  id: '42682640-c0be-4164-8114-3d823fc0f5a1', type: 'builder/heading', version: 1,
  props: { text: 'Новые квартиры <em>у моря</em>' },
};
const catalog: BuilderNode = {
  id: '42682640-c0be-4164-8114-3d823fc0f5a2', type: 'real-estate/catalog', version: 1,
  props: { limit: '3' },
};
const page: NewDocument = {
  kind: 'page', key: 'apartments', locale: 'ru', title: 'Квартиры',
  document: { schemaVersion: 1, roots: [heading, catalog] },
};

async function buildTheme(t: TestContext, modules: ModuleDefinition[], name = 'default') {
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-builder-render-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const { manifest } = await buildSiteTheme({ directory: `packages/theme-${name}`, modules, outDir });
  return { manifest, themesRoot: join(outDir, 'themes') };
}

function pageContent(html: string): string {
  function findArticle(parent: HtmlTree.ParentNode): HtmlTree.Element | undefined {
    for (const child of parent.childNodes) {
      if (!('tagName' in child)) continue;
      if (child.attrs.some(({ name, value }) => name === 'data-template' && value === 'builder/page')) return child;
      const article = findArticle(child);
      if (article) return article;
    }
  }

  function unwrap(nodes: HtmlTree.ChildNode[]): HtmlTree.ChildNode[] {
    return nodes.flatMap((node) => {
      if (node.nodeName === '#comment') return [];
      if (!('tagName' in node)) return [node];
      node.childNodes = unwrap(node.childNodes);
      return node.attrs.some(({ name }) => name === 'data-builder-id') ? node.childNodes : [node];
    });
  }

  const article = findArticle(parse(html));
  assert.ok(article);
  article.childNodes = unwrap(article.childNodes);
  return serialize(article);
}

test('preview shares published content markup and never publishes draft changes', async (t) => {
  const source: Property[] = [
    { slug: 'public', title: 'Первая квартира', price: 250000, published: true, notes: 'Internal sale notes' },
    { slug: 'hidden', title: 'Скрытый объект', price: 600000, published: false },
  ];
  const store = new MemoryBuilderStore();
  const modules = withBuilder([createRealEstateModule(source)], { store });
  const { themesRoot } = await buildTheme(t, modules);
  const { app, login } = await createTestApp({
    modules, themesRoot, locales: ['ru', 'en'], env: { htmlCache: true },
  });
  t.after(() => app.close());
  const draft = await store.create(page, 1);
  const payload = { title: page.title, document: page.document };
  const url = previewUrl(draft.id);
  const malformed = {
    ...payload, document: { schemaVersion: 1, roots: [heading, { ...catalog, props: { limit: '9' } }] },
  };
  const published = () => app.inject({ url: publicUrl });

  assert.equal((await published()).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url, headers: { origin }, payload })).statusCode, 401);
  const author = await login('author@zveno.local');
  assert.equal((await app.inject({ method: 'POST', url, headers: author.headers, payload })).statusCode, 403);
  const editor = await login('editor@zveno.local');
  assert.equal((await app.inject({
    method: 'POST', url, headers: { origin, cookie: editor.headers.cookie }, payload,
  })).statusCode, 403);
  assert.equal((await app.inject({
    method: 'POST', url, headers: { ...editor.headers, origin: 'https://other.invalid' }, payload,
  })).statusCode, 403);
  const invalid = await app.inject({ method: 'POST', url, headers: editor.headers, payload: malformed });
  assert.equal(invalid.statusCode, 400, invalid.body);
  assert.ok(invalid.json().error.fields['document.roots.1.props.limit']);
  const oversized = await app.inject({
    method: 'POST', url, headers: { ...editor.headers, 'content-type': 'application/json' },
    payload: ' '.repeat(MAX_BUILDER_DOCUMENT_BYTES) + JSON.stringify(payload),
  });
  assert.equal(oversized.statusCode, 413, oversized.body);

  const view = await app.inject({ method: 'POST', url, headers: editor.headers, payload });
  assert.equal(view.statusCode, 200, view.body);
  assert.match(view.headers['content-type']!, /^application\/json/);
  assert.equal(view.headers['cache-control'], 'private, no-store');
  const { html: previewHtml } = view.json<{ html: string }>();
  assert.match(previewHtml, /<!doctype html><html lang="ru">/i);
  assert.match(previewHtml, /\/themes\/default\/[^/]+\/assets\/theme\.css/);
  assert.ok(previewHtml.includes(`data-builder-id="${heading.id}"`));
  assert.match(previewHtml, /Новые квартиры &lt;em/);
  assert.doesNotMatch(previewHtml, /<em>у моря|Internal sale notes|Скрытый объект/);
  assert.equal((await published()).statusCode, 404);
  assert.deepEqual(await store.get(draft.id), draft);

  await store.publish(draft.id, draft.revision, 1);
  assert.equal((await app.inject({ url: '/pages/en/apartments' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/pages/xx/apartments' })).statusCode, 404);
  const first = await published();
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.match(first.headers['content-type']!, /^text\/html/);
  assert.match(first.body, /Первая квартира/);
  assert.doesNotMatch(first.body, /data-builder-id|Internal sale notes|Скрытый объект/);
  assert.equal(pageContent(previewHtml), pageContent(first.body));

  const unsaved = await app.inject({
    method: 'POST', url, headers: editor.headers, payload: { ...payload, title: 'Только на холсте' },
  });
  assert.equal(unsaved.statusCode, 200, unsaved.body);
  assert.match(unsaved.json().html, /Только на холсте/);
  assert.equal((await published()).body, first.body);
  assert.deepEqual(await store.get(draft.id), { ...draft, publishedRevision: draft.revision });

  source[0].title = 'Изменённая квартира';
  const second = await published();
  assert.equal(second.statusCode, 200, second.body);
  assert.match(second.body, /Изменённая квартира/);
  assert.doesNotMatch(second.body, /Первая квартира|Internal sale notes|Скрытый объект/);
});

for (const name of ['default', 'plain']) {
  test(`${name} renders builder pages with only public site properties and without a disabled archive link`, async (t) => {
    const store = new MemoryBuilderStore();
    // Include the CMS templates and registration while avoiding the database-backed CMS public hook.
    const modules = withBuilder([{ ...createCmsModule(), public: undefined }], { store });
    const { manifest, themesRoot } = await buildTheme(t, modules, name);
    assert.ok(manifest.templates.includes('cms/archive'));
    const theme = await loadTheme(manifest.name, manifest.version, themesRoot);
    const sites: TemplateProps['site'][] = [];
    const { app, login } = await createTestApp({
      modules, locales: ['ru', 'en'],
      public: {
        ...theme,
        render(template, input) {
          const props = input as TemplateProps;
          sites.push(props.site);
          return theme.render(template, props);
        },
      },
    });
    t.after(() => app.close());
    const draft = await store.create({ ...page, document: { ...page.document, roots: [heading] } }, 1);
    await store.publish(draft.id, draft.revision, 1);
    const editor = await login('editor@zveno.local');
    const published = await app.inject({ url: publicUrl });
    const preview = await app.inject({
      method: 'POST', url: previewUrl(draft.id), headers: editor.headers,
      payload: { title: draft.title, document: draft.document },
    });
    assert.equal(published.statusCode, 200, published.body);
    assert.equal(preview.statusCode, 200, preview.body);
    assert.doesNotMatch(published.body, /href="\/blog"/);
    assert.doesNotMatch(preview.json().html, /href="\/blog"/);
    const site = { name: 'Zveno', locales: ['ru', 'en'], defaultLocale: 'ru', archiveEnabled: false };
    assert.deepEqual(sites, [site, site]);
  });
}

test('preview explains unavailable blocks and a restored provider renders supported versions', async (t) => {
  const store = new MemoryBuilderStore();
  const realEstate = createRealEstateModule([
    { slug: 'restored', title: 'Подключённый каталог', price: 250000, published: true },
  ]);
  const original = realEstate.builder.blocks[0];
  const load = original.load!;
  let loadCalls = 0;
  const provider: ModuleDefinition = {
    ...realEstate,
    builder: { blocks: [{ ...original, async load(input) { loadCalls++; return load(input); } }] },
  };
  const modules = withBuilder([provider], { store });
  const { themesRoot } = await buildTheme(t, modules);
  const future = {
    ...catalog, id: '42682640-c0be-4164-8114-3d823fc0f5a3', version: 2,
    props: { limit: '6', hidden: 'Opaque settings' },
  };
  const document = { ...page.document, roots: [...page.document.roots, future] };
  const stored = await store.create({ ...page, document }, 1);
  await store.publish(stored.id, stored.revision, 1);

  // The installed theme still includes the component after the provider is disabled.
  const disabled = await createTestApp({ modules: withBuilder([], { store }), themesRoot });
  t.after(() => disabled.app.close());
  const editor = await disabled.login('editor@zveno.local');
  const request = {
    method: 'POST' as const, url: previewUrl(stored.id),
    payload: { title: page.title, document },
  };
  const unavailable = await disabled.app.inject({ ...request, headers: editor.headers });
  assert.equal(unavailable.statusCode, 200, unavailable.body);
  assert.match(unavailable.json().html, /real-estate\/catalog.*Модуль блока не подключён/s);
  assert.doesNotMatch(unavailable.json().html, /Opaque settings|Подключённый каталог/);
  const omitted = await disabled.app.inject({ url: publicUrl });
  assert.equal(omitted.statusCode, 200, omitted.body);
  assert.doesNotMatch(omitted.body, /real-estate\/catalog|Opaque settings|Подключённый каталог/);
  assert.equal(loadCalls, 0);

  const restored = await createTestApp({ modules, themesRoot });
  t.after(() => restored.app.close());
  const restoredEditor = await restored.login('editor@zveno.local');
  const rejected = await restored.app.inject({
    ...request, headers: restoredEditor.headers,
    payload: { ...request.payload, document: { ...document, roots: [heading, catalog, { ...future, props: {} }] } },
  });
  assert.equal(rejected.statusCode, 400, rejected.body);
  assert.equal(loadCalls, 0);
  const preview = await restored.app.inject({ ...request, headers: restoredEditor.headers });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.match(preview.json().html, /Подключённый каталог/);
  assert.match(preview.json().html, /real-estate\/catalog.*Версия блока не поддерживается/s);
  assert.doesNotMatch(preview.json().html, /Opaque settings/);
  const published = await restored.app.inject({ url: publicUrl });
  assert.equal(published.statusCode, 200, published.body);
  assert.match(published.body, /Подключённый каталог/);
  assert.doesNotMatch(published.body, /real-estate\/catalog|Opaque settings/);
  assert.equal(loadCalls, 2);
  assert.deepEqual((await store.get(stored.id))?.document, document);
});

test('resolves nested media in one batch and gives loaders migrated settings', async () => {
  const definition: BuilderBlock = {
    name: 'card', label: 'Card', category: 'Media', container: true, version: 2,
    fields: [
      { type: 'text', name: 'title', label: 'Title', required: true },
      { type: 'image', name: 'image', label: 'Image' },
      { type: 'group', name: 'items', label: 'Items', fields: [{ type: 'image', name: 'cover', label: 'Cover' }] },
    ],
    migrations: { 1: ({ label, ...props }) => ({ ...props, title: label }) },
    async load({ props, locale }) {
      const { title, image } = props;
      props.title = 'Local loader mutation';
      return { title, image, locale };
    },
  };
  const mediaCatalog: Catalog = new Map([['media/card', definition]]);
  const nested = { ...catalog, type: 'media/card', props: { label: 'Nested', image: { mediaId: 7 } } };
  const document = { ...page.document, roots: [{
    ...heading, type: 'media/card', props: { label: ' Main ', items: [{ cover: { mediaId: 7 } }] },
    children: [nested],
  }] };
  const stored = structuredClone(document);
  const requests: (readonly number[])[] = [];
  let templateProps: TemplateProps | undefined;
  await renderDocument({
    document, title: page.title, locale: 'ru', mode: 'public', catalog: mediaCatalog,
    site: { name: 'Zveno', locales: ['ru'], defaultLocale: 'ru' }, settings: {},
    media: {
      async resolve(ids) {
        requests.push(ids);
        return new Map([[7, {
          id: 7, url: '/media/cover', width: 800, height: 600, mime: 'image/webp',
          alt: { ru: 'Обложка' }, variants: [{ format: 'webp', width: 400, url: '/media/cover-small' }],
        }]]);
      },
    },
    theme: {
      assetBase: '/theme',
      render(template, props) {
        assert.equal(template, 'builder/page');
        templateProps = props as TemplateProps;
        return { head: '', body: '' };
      },
    },
  });
  assert.deepEqual(requests, [[7]]);
  const image = {
    src: '/media/cover', width: 800, height: 600, alt: 'Обложка',
    sources: [{ type: 'image/webp', srcset: '/media/cover-small 400w' }],
  };
  const root = templateProps?.builderPage?.roots[0];
  assert.deepEqual(root?.props, { title: 'Main', items: [{ cover: image }] });
  assert.deepEqual(root?.children?.[0], {
    type: 'media/card',
    props: { title: 'Nested', image },
    data: { title: 'Nested', image: { mediaId: 7 }, locale: 'ru' },
  });
  assert.deepEqual(document, stored);
});
