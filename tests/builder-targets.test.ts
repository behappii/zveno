import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRealEstateModule } from '../examples/real-estate/index.ts';
import { properties } from '../examples/real-estate/data.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import type { NewDocument } from '../modules/builder/src/store.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { buildIslands } from '../scripts/build-islands.ts';
import { createTestApp } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

const template: NewDocument = {
  kind: 'template', key: 'real-estate/property', locale: 'ru', title: 'Квартира',
  document: { schemaVersion: 1, roots: [
    { id: crypto.randomUUID(), type: 'real-estate/gallery', version: 1, props: {} },
    { id: crypto.randomUUID(), type: 'builder/heading', version: 1, props: { text: 'Стоимость' } },
    { id: crypto.randomUUID(), type: 'real-estate/price', version: 1, props: {} },
  ] },
};

test('one published template resolves each public property once in its own locale', async (t) => {
  const store = new MemoryBuilderStore();
  const source = structuredClone(properties);
  const provider = createRealEstateModule(source);
  const calls: { slug: string; locale: string }[] = [];
  const [target] = provider.builder.targets;
  const resolve = target.resolve;
  target.resolve = async input => {
    calls.push(input);
    return resolve(input);
  };
  const modules = withBuilder([provider], { store });
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-builder-targets-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await buildSiteTheme({ directory: 'packages/theme-default', modules, outDir });
  const { app } = await createTestApp({
    modules, themesRoot: join(outDir, 'themes'), locales: ['ru', 'en'], env: { htmlCache: true },
  });
  t.after(() => app.close());
  const draft = await store.create(template, 1);
  assert.equal((await app.inject('/properties/sea')).statusCode, 404);
  await store.publish(draft.id, draft.revision, 1);
  for (const [slug, price] of [['sea', '12500000'], ['park', '6800000']]) {
    const page = await app.inject('/properties/' + slug);
    assert.equal(page.statusCode, 200);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.body.replace(/\s/g, ''), new RegExp(slug + '\\.jpg.*Стоимость.*' + price));
    assert.doesNotMatch(page.body, /data-builder-id/);
  }
  assert.equal((await app.inject('/properties/hidden')).statusCode, 404);
  source[0].published = false;
  assert.equal((await app.inject('/properties/sea')).statusCode, 404);
  assert.equal((await app.inject('/ru/properties/park')).statusCode, 404);
  assert.equal((await app.inject('/xx/properties/park')).statusCode, 404);
  assert.equal((await app.inject('/en/properties/park')).statusCode, 404);
  const en = await store.create({ ...template, locale: 'en' }, 1);
  await store.publish(en.id, en.revision, 1);
  assert.equal((await app.inject('/en/properties/park')).statusCode, 200);
  assert.deepEqual(calls, [
    { slug: 'sea', locale: 'ru' }, { slug: 'park', locale: 'ru' }, { slug: 'hidden', locale: 'ru' },
    { slug: 'sea', locale: 'ru' }, { slug: 'park', locale: 'en' },
  ]);
});

test('samples require edit access and preview resolves the slug again without saving the selection', async (t) => {
  const store = new MemoryBuilderStore();
  const source = structuredClone(properties.slice(0, 3));
  source[0].notes = 'Internal notes';
  const module = createRealEstateModule(source);
  const loaded = new Map<string, unknown>();
  for (const block of module.builder.blocks) {
    const load = block.load!;
    block.load = async input => {
      loaded.set(block.name, input.record);
      return load(input);
    };
  }
  const modules = withBuilder([module], { store });
  const { app, login } = await createTestApp({
    modules, locales: ['ru', 'en'],
    public: { assetBase: '/', render: (_name, props) => ({ head: '', body: JSON.stringify(props) }) },
  });
  t.after(() => app.close());
  const samples = '/api/builder/targets/real-estate/property/samples';
  const author = await login('author@zveno.local');
  const { headers } = await login('admin@zveno.local');
  assert.equal((await app.inject(samples)).statusCode, 401);
  assert.equal((await app.inject({ url: samples, headers: author.headers })).statusCode, 403);
  const get = (url: string) => app.inject({ url, headers });
  const list = await get(samples + '?locale=ru');
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.json().samples, source.slice(0, 2).map(item => ({ slug: item.slug, label: item.title })));
  assert.equal((await get(samples + '?locale=xx')).statusCode, 400);
  assert.equal((await get(samples.replace('/property/', '/other/'))).statusCode, 404);
  const catalog = await get('/api/builder/catalog');
  assert.deepEqual(catalog.json().targets, [{ key: template.key, label: 'Квартира', path: '/properties/:slug' }]);
  assert.doesNotMatch(catalog.body, /Internal notes|\.svelte|samples|resolve/);
  const documents = '/api/builder/documents';
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload });
  assert.equal((await post(documents, { ...template, key: 'other/target' })).statusCode, 400);
  assert.equal((await post(documents, { ...template, kind: 'page', key: 'property' })).statusCode, 400);
  const created = await post(documents, template);
  assert.equal(created.statusCode, 201, created.body);
  const saved = created.json();
  assert.equal((await post(documents, template)).statusCode, 409);
  assert.deepEqual((await get(documents + '/' + saved.id)).json(), saved);
  const url = documents + '/' + saved.id + '/preview';
  const preview = (patch: object) => post(url, { title: template.title, document: template.document, ...patch });
  assert.equal((await preview({})).statusCode, 400);
  assert.equal((await preview({ slug: '../sea' })).statusCode, 400);
  assert.equal((await preview({ slug: 'sea', record: { price: 999 } })).statusCode, 400);
  assert.equal((await preview({ slug: 'hidden' })).statusCode, 404);
  assert.equal((await preview({ slug: 'bogus' })).statusCode, 404);
  const result = await preview({
    slug: 'sea', document: { schemaVersion: 1, roots: [...template.document.roots, {
      id: crypto.randomUUID(), type: 'real-estate/catalog', version: 1, props: { limit: '3' },
    }] },
  });
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.headers['cache-control'], 'private, no-store');
  assert.match(result.json().html, /12500000/);
  assert.doesNotMatch(result.json().html, /Internal notes/);
  assert.ok(loaded.get('price'));
  assert.deepEqual(loaded.get('gallery'), loaded.get('price'));
  assert.equal(loaded.get('catalog'), undefined);
  assert.deepEqual(await store.get(saved.id), saved);
  assert.equal((await post(documents + '/' + saved.id + '/publish', { expectedRevision: 1 })).statusCode, 200);
  source.splice(0, 2);
  assert.equal((await preview({ slug: 'sea' })).statusCode, 404);
  assert.deepEqual((await get(samples)).json(), { samples: [] });
});

test('Builder checks owner names before activation and keeps each activated namespace', () => {
  const calls: string[] = [];
  const owner: ModuleDefinition = {
    name: 'notes', version: '1',
    builder: {
      activate(module) {
        calls.push(module.name);
        return { ...module, name: 'other' };
      },
    },
  };
  assert.throws(() => withBuilder([owner, owner]), /Duplicate module: notes/);
  assert.deepEqual(calls, []);
  assert.throws(() => withBuilder([owner]), /notes.*other/);
  assert.deepEqual(calls, ['notes']);
});

test('a late path reservation fails before any owner registers routes, using the site locales', async () => {
  const events: string[] = [];
  const owner: ModuleDefinition = {
    name: 'notes', version: '1',
    builder: {
      activate(module) {
        events.push('activate');
        return {
          ...module,
          builder: {
            reservesPath(prefix, locales) {
              events.push('validate ' + prefix);
              return prefix === 'properties' && locales.includes('en');
            },
          },
        };
      },
    },
    register() { events.push('register'); },
  };
  const modules = withBuilder([createRealEstateModule(), owner], { store: new MemoryBuilderStore() });
  assert.deepEqual(events, ['activate']);
  await assert.rejects(createTestApp({ modules, locales: ['ru', 'en'] }), /properties.*notes/);
  assert.deepEqual(events, ['activate', 'validate properties']);
  const { app } = await createTestApp({ modules, locales: ['ru'] });
  try {
    assert.deepEqual(events, ['activate', 'validate properties', 'validate properties', 'register']);
  } finally { await app.close(); }
});

test('disabled owners cannot leave blocks and targets behind in an already composed Builder', () => {
  const provider = createRealEstateModule();
  const [owner, builder] = withBuilder([provider]);
  assert.doesNotThrow(() => new ModuleRegistry([builder, owner], ['ru']));
  assert.throws(() => new ModuleRegistry([builder], ['ru']), /real-estate/);
  assert.throws(() => new ModuleRegistry([...withBuilder([]), provider], ['ru']), /real-estate/);
});

test('Builder compares the selected declarations, including their component and route paths', () => {
  const provider = createRealEstateModule();
  const [owner, builder] = withBuilder([provider]);
  // Rewrapping the declaration does not replace its blocks or targets.
  const copy = { ...owner, builder: { ...owner.builder } };
  assert.doesNotThrow(() => new ModuleRegistry([copy, builder], ['ru']));
  const moved = { ...owner, blocks: { ...owner.blocks, price: '/Other.svelte' } };
  assert.throws(() => new ModuleRegistry([moved, builder], ['ru']), /real-estate/);
  provider.builder.targets[0].path = '/changed/:slug';
  assert.throws(() => new ModuleRegistry([owner, builder], ['ru']), /real-estate/);
  provider.builder.targets.splice(0);
  assert.throws(() => new ModuleRegistry([owner, builder], ['ru']), /real-estate/);
});

test('a different target instance cannot silently retain the previous data source', () => {
  class Target {
    name = 'detail';
    label = 'Detail';
    path = '/items/:slug';
    #source: string;
    constructor(source: string) { this.#source = source; }
    async samples() { return []; }
    async resolve() { return { title: this.#source }; }
  }
  const [owner, builder] = withBuilder([{
    name: 'items', version: '1', builder: { targets: [new Target('old')] },
  }]);
  const changed = { ...owner, builder: { targets: [new Target('new')] } };
  assert.throws(() => new ModuleRegistry([changed, builder], ['ru']), /items/);
});

test('a provider cannot redirect an approved target during route registration', async (t) => {
  const provider = createRealEstateModule();
  const [target] = provider.builder.targets;
  const store = new MemoryBuilderStore();
  const modules = withBuilder([{
    ...provider,
    register() { target.path = '/blog/:slug'; },
  }], { store });
  const { app, login } = await createTestApp({
    modules, public: { assetBase: '/', render: () => ({ head: '', body: 'Approved route' }) },
  });
  t.after(() => app.close());
  const draft = await store.create(template, 1);
  await store.publish(draft.id, draft.revision, 1);
  const { headers } = await login('editor@zveno.local');
  const catalog = await app.inject({ url: '/api/builder/catalog', headers });
  assert.equal(catalog.json().targets[0].path, '/properties/:slug');
  assert.equal((await app.inject('/properties/sea')).statusCode, 200);
  assert.equal((await app.inject('/blog/sea')).statusCode, 404);
});

test('island builds check Builder routes only when the site locales are known', async (t) => {
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-builder-islands-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const modules = withBuilder([createRealEstateModule(), {
    name: 'notes', version: '1',
    builder: { reservesPath: (prefix, locales) => prefix === 'properties' && !locales.includes('ru') },
  }]);
  await buildIslands(modules, outDir);
  await buildIslands(modules, outDir, ['ru']);
  await assert.rejects(buildIslands(modules, outDir, ['en']), /properties.*notes/);
});

test('rejects duplicate target paths, duplicate names and ambiguous or reserved patterns at startup', () => {
  const provider = createRealEstateModule();
  const [target] = provider.builder.targets;
  function site(name: string, path: string) {
    return withBuilder([{ ...provider, builder: { targets: [target, { ...target, name, path }] } }]);
  }
  assert.throws(() => site('property', '/other/:slug'), /real-estate\/property/);
  assert.throws(() => site('other', '/properties/:slug'), /properties/);
  for (const path of ['/pages/:slug', '/api/:slug', '/:prefix/:slug', '/houses', '/*']) {
    assert.throws(() => site('other', path), /path/i);
  }
});

test('a template cannot shadow a CMS wildcard route, a taxonomy or a configured locale', async (t) => {
  const cms: ModuleDefinition = {
    ...createCmsModule({ entryExtension: {
      editorComponent: '/module/Entry.svelte', admin: { menu: [], pages: [] },
      permissions: [], contentTypes: [], registerRoutes() {},
      taxonomies: [{ name: 'topic', hierarchical: false, contentTypes: ['post'] }],
      public: { registerRoutes() {}, archive: async () => ({ head: '', body: '' }), navigation: async () => undefined },
    } }),
    // Keep the CMS wildcard dispatch without requiring the public content database.
    public(app) { app.get('/*', async request => 'CMS ' + request.url); },
  };
  async function start(prefix: string, modules: ModuleDefinition[] = [cms]) {
    const provider = createRealEstateModule();
    provider.builder.targets[0].path = '/' + prefix + '/:slug';
    const { app } = await createTestApp({
      modules: withBuilder([...modules, provider], { store: new MemoryBuilderStore() }),
      locales: ['ru', 'en'],
      public: { assetBase: '/', render: () => ({ head: '', body: '' }) },
    });
    t.after(() => app.close());
    return app;
  }
  const site = await start('properties');
  for (const url of ['/blog/story', '/en/about', '/topic/news']) {
    assert.equal((await site.inject(url)).body, 'CMS ' + url);
  }
  for (const prefix of ['blog', 'en', 'topic', 'search']) {
    await assert.rejects(start(prefix), new RegExp('/' + prefix + '/:slug'));
  }
  await assert.rejects(start('en', []), /\/en\/:slug/);
  await start('blog', []);
});

test('template creation offers only missing locale and target pairs, default language first', async () => {
  const { templateChoices } = await import('../modules/builder/admin/templates.ts');
  const catalog = {
    targets: [{ key: template.key, label: 'Квартира', path: '/properties/:slug' }],
    locales: ['en', 'ru'], defaultLocale: 'ru',
  };
  const page = { ...template, kind: 'page' as const };
  assert.deepEqual(templateChoices(catalog, [page]).map(option => option.locale), ['ru', 'en']);
  assert.deepEqual(templateChoices(catalog, [template]), [{ ...catalog.targets[0], locale: 'en' }]);
  assert.deepEqual(templateChoices(catalog, [template, { ...template, locale: 'en' }]), []);
});
