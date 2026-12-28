import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDefinition } from '@zveno/module-kit';
import { withBuilder } from '../modules/builder/src/index.ts';
import { createEntrySeedSchema, schemaForType } from '../modules/cms/src/config.ts';
import { createCmsModule, defineType, editorial } from '../modules/cms/src/index.ts';
import { siteKeys } from '../modules/cms/src/site/types.ts';

const context = { locale: 'en', archiveMode: 'full' } as const;

function templateSamples(module: ModuleDefinition) {
  assert.ok(module.templateSamples);
  assert.deepEqual(Object.keys(module.templateSamples).sort(), Object.keys(module.templates ?? {}).sort());
  return module.templateSamples;
}

test('CMS samples provide data for every content type using the page and post templates', () => {
  const product = defineType({
    name: 'product', label: 'Product', fields: [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'description', label: 'Description', type: 'textarea', required: true },
      { name: 'category', label: 'Category', type: 'slug', required: true },
      { name: 'price', label: 'Price', type: 'number', required: true },
      { name: 'inStock', label: 'In stock', type: 'boolean', required: true },
    ],
  });
  const post = defineType({
    name: 'post', label: 'Post', fields: [
      { name: 'summary', label: 'Summary', type: 'textarea', required: true },
      { name: 'imageMediaId', label: 'Cover', type: 'text', required: true },
    ],
  });
  const variant = defineType({ name: 'product-variant-', label: 'Product variant', fields: [] });
  const samples = templateSamples(createCmsModule({
    entryExtension: { ...editorial, contentTypes: [post, product, variant], taxonomies: [] },
  }));

  const pages = samples.page(context);
  assert.ok(Array.isArray(pages));
  assert.deepEqual(pages.map(({ entry }) => entry?.type), ['page', 'product', 'product-variant-']);
  const productEntry = pages[1].entry;
  assert.ok(productEntry);
  assert.equal(productEntry.locale, 'en');
  assert.equal(productEntry.status, 'published');
  assert.ok(schemaForType(product).safeParse(productEntry.data).success);
  assert.ok(createEntrySeedSchema([variant], ['en']).safeParse(pages[2].entry).success);

  const article = samples.post(context);
  assert.ok('entry' in article && article.entry);
  assert.equal(article.entry.type, 'post');
  assert.equal(article.entry.locale, 'en');
  assert.ok(schemaForType(post).safeParse(article.entry.data).success);
  assert.ok(article.entry.publishedAt instanceof Date);
  const publishedAt = article.entry.publishedAt.toISOString();
  article.entry.publishedAt.setUTCFullYear(2000);
  article.entry.data.summary = 0;
  const nextArticle = samples.post(context);
  assert.ok('entry' in nextArticle && nextArticle.entry);
  assert.ok(schemaForType(post).safeParse(nextArticle.entry.data).success);
  assert.ok(nextArticle.entry.publishedAt instanceof Date);
  assert.equal(nextArticle.entry.publishedAt.toISOString(), publishedAt);
  assert.notStrictEqual(nextArticle.entry.blocks, article.entry.blocks);
});

test('CMS keeps the required post sample in a profile without posts and uses a null entry for 404', () => {
  const samples = templateSamples(createCmsModule({
    entryExtension: { ...editorial, contentTypes: [], taxonomies: [] },
  }));
  const page = samples.page(context);
  assert.ok('entry' in page && page.entry);
  assert.equal(page.entry.type, 'page');

  const post = samples.post({ ...context, locale: 'ru' });
  assert.ok('entry' in post && post.entry);
  assert.equal(post.entry.type, 'post');
  assert.equal(post.entry.locale, 'ru');
  assert.equal(typeof post.entry.data.excerpt, 'string');

  const missing = samples['404'](context);
  assert.ok('entry' in missing);
  assert.equal(missing.entry, null);
});

test('CMS archive samples match the full and paged public props, including empty results', () => {
  const { archive } = templateSamples(createCmsModule());
  const full = archive(context);
  assert.ok(Array.isArray(full));
  assert.equal(full.length, 2);
  assert.ok(full.every((sample) => sample.entry === null && !('archive' in sample)));
  assert.ok(full.some(({ entries }) => entries?.length === 0));
  const fullEntry = full.find(({ entries }) => entries?.length)?.entries?.[0];
  assert.ok(fullEntry);
  assert.equal(fullEntry.type, 'post');
  assert.equal(fullEntry.locale, 'en');
  assert.deepEqual(fullEntry.data.availableLocales, ['EN']);
  assert.ok(Array.isArray(fullEntry.blocks));

  const paged = archive({ ...context, archiveMode: 'paged' });
  assert.ok(Array.isArray(paged));
  assert.equal(paged.length, 2);
  assert.ok(paged.every((sample) => sample.entry === null && !('entries' in sample)));
  const filled = paged.find((sample) => sample.archive?.items.length)?.archive;
  assert.ok(filled);
  assert.equal(filled.items[0].locale, 'en');
  assert.deepEqual(filled.items[0].data.availableLocales, ['EN']);
  assert.ok(filled.items[0].publishedAt instanceof Date);
  assert.equal('blocks' in filled.items[0], false);
  assert.equal('status' in filled.items[0], false);
  assert.equal(filled.pagination.perPage, 20);
  assert.equal(filled.pagination.pages, Math.ceil(filled.pagination.total / filled.pagination.perPage));
  assert.deepEqual(paged.find((sample) => sample.archive?.items.length === 0)?.archive?.pagination, {
    page: 1, perPage: 20, pages: 1, total: 0,
  });
});

test('all CMS samples include fresh localized site settings and resolved menus', () => {
  const samples = templateSamples(createCmsModule());
  const seen = new Set<unknown>();
  for (const locale of ['en', 'ru']) {
    for (const archiveMode of ['full', 'paged'] as const) {
      for (const [key, sample] of Object.entries(samples)) {
        const result = sample({ locale, archiveMode });
        for (const { settings, menus } of 'entry' in result ? [result] : result) {
          assert.ok(settings, key);
          for (const setting of siteKeys) assert.equal(typeof settings[setting], 'string', setting);
          assert.ok(menus, key);
          for (const links of [menus.header, menus.footer]) {
            assert.ok(Array.isArray(links), key);
            for (const { label, href } of links) {
              assert.equal(typeof label, 'string', key);
              assert.match(href, /^\/(?!\/)/, key);
            }
          }
          for (const value of [settings, menus, menus.header, menus.footer, ...menus.header, ...menus.footer]) {
            assert.equal(seen.has(value), false, key);
            seen.add(value);
          }
        }
      }
    }
  }
});

test('CMS page and post samples use the registered block versions', () => {
  const samples = templateSamples(createCmsModule({
    blocks: [{ name: 'note', label: 'Note', version: 2, fields: [], migrations: { 1: (props) => props } }],
  }));
  for (const key of ['page', 'post']) {
    const sample = samples[key](context);
    assert.ok('entry' in sample);
    assert.deepEqual(sample.blockVersions, { note: 2 });
    sample.blockVersions.note = 9;
    const next = samples[key](context);
    assert.ok('entry' in next);
    assert.deepEqual(next.blockVersions, { note: 2 });
  }
});

test('Builder supplies a fresh renderable page tree with no CMS entry', () => {
  const [builder] = withBuilder([]);
  const { page } = templateSamples(builder);
  const sample = page(context);
  assert.ok('entry' in sample && sample.builderPage);
  assert.equal(sample.entry, null);
  assert.ok(sample.builderPage.title);
  const [root] = sample.builderPage.roots;
  assert.equal(root.type, 'builder/text');
  assert.equal(typeof root.props.text, 'string');

  root.props.text = '';
  const next = page(context);
  assert.ok('entry' in next && next.builderPage);
  assert.ok(next.builderPage.roots[0].props.text);
});
