import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import {
  collectBlocks,
  createCatalogRegistry,
  describeCatalog,
} from '../packages/block-kit/src/catalog.ts';
import { defineModule, type BuilderBlock, type ModuleDefinition } from '../packages/module-kit/src/index.ts';

const card: BuilderBlock = {
  name: 'card', label: 'Карточка', category: 'Материалы', version: 1,
  fields: [{ type: 'text', name: 'headline', label: 'Заголовок', required: true }],
};

function provider(name: string, ...blocks: BuilderBlock[]): ModuleDefinition {
  return defineModule({
    name, version: '1.0.0', blocks: { card: '/private/Card.svelte' }, builder: { blocks },
  });
}

test('keeps local block names distinct across owners and ignores legacy components', () => {
  const shop = provider('shop', {
    ...card, version: 2,
    fields: [{ name: 'sku', type: 'text', label: 'Артикул', required: true }],
    migrations: { 1: ({ code }) => ({ sku: code }) },
  });
  const catalog = collectBlocks([
    shop, provider('news', card),
    { name: 'legacy', version: '1', blocks: { card: '/legacy/Card.svelte' } },
  ]);
  assert.deepEqual([...catalog.keys()].sort(), ['news/card', 'shop/card']);
  assert.equal(catalog.get('shop/card')?.name, 'card');
  const registry = createCatalogRegistry(catalog);
  const old = { type: 'shop/card', version: 1, props: { code: 'A' } };
  const current = { type: 'shop/card', version: 2, props: { sku: 'A' } };
  const news = { type: 'news/card', version: 1, props: { headline: 'Title' } };
  assert.deepEqual(registry.upgrade(old), { known: true, block: current });
  assert.deepEqual(registry.validate([old, news]).blocks, [current, news]);
  assert.deepEqual(Object.keys(registry.validate([old, { ...news, props: {} }]).errors), [
    'blocks.1.props.headline',
  ]);
  assert.equal(registry.upgrade({ ...news, type: 'card' }).known, false);
  assert.equal(registry.upgrade({ ...news, type: 'news/card/wrong' }).known, false);
  assert.equal(registry.upgrade({ ...news, version: 2 }).known, false);
  assert.deepEqual(old.props, { code: 'A' });
});

test('reports the owner of invalid block definitions and missing components', () => {
  const news = provider('news', card);
  assert.throws(() => collectBlocks([provider('news', card, card)]), /news\/card/);
  assert.throws(() => collectBlocks([news, news]), /news\/card/);
  assert.throws(() => collectBlocks([{ ...news, blocks: {} }]), /news\/card/);
  assert.throws(() => collectBlocks([{ ...news, blocks: Object.create(news.blocks!) }]), /news\/card/);
  assert.throws(() => collectBlocks([{ ...news, blocks: { card: 'Card.svelte' } }]), /news\/card/);
  assert.throws(() => collectBlocks([provider('news', { ...card, name: 'news/card' })]), /Invalid block name/);
  assert.throws(() => collectBlocks([provider('news', { ...card, version: 2 })]), /missing migration/);
});

test('only the owner’s prepared block handles can replace absolute paths', () => {
  const news = provider('news', card);
  const catalogFor = (value: string) => collectBlocks([{ ...news, blocks: { card: value } }]);
  assert.equal(catalogFor('zveno:news/blocks/Cards/Item_1').get('news/card'), card);
  for (const handle of [
    'zveno:shop/blocks/Card', 'zveno:news-shop/blocks/Card', 'zveno:news/admin/Card',
    'zveno:news/blocks/Card.svelte', 'zveno:news/blocks/', 'zveno:news/blocks//Card', 'zveno:news/blocks/../Card',
  ]) {
    assert.throws(() => catalogFor(handle), /news\/card/, handle);
  }
});

test('library descriptions omit server configuration, paths and custom field metadata', () => {
  const fields = [{
    name: 'items', label: 'Набор', type: 'group', component: '/private/control.svelte',
    fields: [{
      type: 'select', name: 'style', label: 'Стиль', lookup: () => 'secret',
      options: [{ value: 'blue', label: 'Синий', secret: 'private' }],
    }],
  }] as const;
  const catalog = collectBlocks([provider('news', {
    ...card, fields, version: 2, migrations: { 1: props => props },
    load: async () => ({ secret: 'private' }), richText: z.never(),
  })]);
  assert.deepEqual(describeCatalog(catalog), [{
    key: 'news/card', label: card.label, category: card.category, version: 2,
    fields: [{
      name: 'items', label: 'Набор', type: 'group',
      fields: [{
        type: 'select', name: 'style', label: 'Стиль', options: [{ value: 'blue', label: 'Синий' }],
      }],
    }],
  }]);
});

test('rich text requires an explicit server schema and props cannot override configuration', () => {
  const fields = [{ type: 'richText', name: 'doc', label: 'Текст', required: true }] as const;
  const registry = createCatalogRegistry(collectBlocks([
    provider('news', { ...card, fields }),
    provider('shop', { ...card, fields, richText: z.object({ type: z.literal('doc') }).strict() }),
  ]));
  const shop = { type: 'shop/card', version: 1, props: { doc: { type: 'doc' } } };
  assert.deepEqual(registry.validate([shop]).errors, {});
  assert.ok(registry.validate([{ ...shop, type: 'news/card' }]).errors['blocks.0.props.doc']);
  for (const key of ['richText', 'load', 'fields']) {
    for (const value of [true, undefined]) {
      assert.ok(registry.validate([{ ...shop, props: { ...shop.props, [key]: value } }]).errors['blocks.0.props']);
    }
  }
});

test('real-estate reads public cards at load time and keeps settings separate', async () => {
  const { createRealEstateModule } = await import('../examples/real-estate/index.ts');
  const source = [
    { slug: 'hidden', published: false, title: 'Не опубликовано', price: 99, notes: 'secret' },
    ...Array.from({ length: 7 }, (_, i) => ({
      slug: String(i), published: true, title: 'Квартира ' + i, price: i, notes: 'secret',
    })),
  ];
  const catalog = collectBlocks([createRealEstateModule(source)]);
  const key = 'real-estate/catalog';
  const load = catalog.get(key)?.load;
  assert.ok(load);
  const registry = createCatalogRegistry(catalog);
  const props = { limit: '3' };
  const request = { locale: 'ru', props, query: {} };
  for (const limit of ['3', '6']) {
    assert.deepEqual(registry.validate([{ type: key, version: 1, props: { limit } }]).errors, {});
  }
  assert.ok(registry.validate([{ type: key, version: 1, props: { limit: '9' } }]).errors['blocks.0.props.limit']);
  const expected = source.slice(1).map(({ slug, title, price }) => ({ slug, title, price }));
  assert.deepEqual(await load(request), { cards: expected.slice(0, 3), city: '', page: 1, pages: 3 });
  assert.deepEqual(await load({ ...request, props: { limit: '6' } }), { cards: expected.slice(0, 6), city: '', page: 1, pages: 2 });
  source[1].published = false;
  assert.deepEqual(await load(request), { cards: expected.slice(1, 4), city: '', page: 1, pages: 2 });
  assert.deepEqual(props, { limit: '3' });
});
