import assert from 'node:assert/strict';
import test from 'node:test';
import { cmsBlocks } from '../modules/cms/src/blocks/definitions.ts';
import { defineBlock } from '../modules/cms/src/blocks/define.ts';
import { BlockMigrationError, createBlockRegistry } from '../modules/cms/src/blocks/registry.ts';
import { publicFixtures } from '../modules/cms/src/public-fixtures.ts';
import { prepareEntryForRender } from '../modules/cms/src/render-entry.ts';
import { extractSearchText } from '../modules/cms/src/search/extract.ts';
import { fromCanvas, toCanvas } from '../modules/cms/src/builder-adapter.ts';

const registry = createBlockRegistry(cmsBlocks);

test('qualified CMS blocks use the same schema and migration without changing unknown neighbours', () => {
  const image = { type: 'cms/image', version: 1, props: { image: { mediaId: 7 } } };
  const future = { type: 'cms/image', version: 42, props: { opaque: [1, { data: true }] } };
  const foreign = { ...image, type: 'other/image' };
  const checked = registry.validate([image, future, foreign]);
  assert.deepEqual(checked.errors, {});
  assert.deepEqual(checked.blocks, [{ ...image, type: 'image', version: 2 }, future, foreign]);
  assert.equal(registry.get('cms/image'), registry.get('image'));
  const invalid = registry.validate([{ ...image, props: { image: { mediaId: -7 } } }]);
  assert.ok(Object.keys(invalid.errors).some(key => key.startsWith('blocks.0.props.image')));
  const canvas = toCanvas(checked.blocks);
  canvas.roots[0].props.caption = 'Edited';
  assert.deepEqual(fromCanvas(canvas).slice(1), [future, foreign]);
});

test('a qualified image in a stored snapshot resolves media and contributes to search', async () => {
  const props = { image: { mediaId: 7 }, caption: 'Ocean' };
  const entry = { blocks: [{ type: 'cms/image', version: 2, props }] };
  const file = { id: 7, url: '/media/7', width: 400, height: 300, mime: 'image/png', alt: {}, variants: [] };
  const calls: number[][] = [];
  const prepared = await prepareEntryForRender(entry, {
    blocks: registry, locale: 'ru',
    media: { async resolve(ids) { calls.push([...ids]); return new Map([[7, file]]); } },
  });
  assert.deepEqual(calls, [[7]]);
  assert.deepEqual(prepared.blocks[0].props.image, {
    src: file.url, width: 400, height: 300, alt: '', sources: [],
  });
  assert.deepEqual(entry.blocks[0].props.image, { mediaId: 7 });
  assert.equal(extractSearchText(entry.blocks), 'Ocean');
});

test('every demo block passes its schema unchanged', () => {
  const failures: string[] = [];
  for (const entry of publicFixtures('ru')) {
    const { blocks, errors } = registry.validate(entry.blocks);
    for (const [key, message] of Object.entries(errors)) failures.push(`${entry.slug} ${entry.locale} ${key}: ${message}`);
    const upgraded = entry.blocks.map((block) => registry.upgrade(block as never).block);
    assert.deepEqual(blocks, upgraded, `${entry.slug} ${entry.locale}: validation must not change upgraded blocks`);
    entry.blocks.forEach((block, index) => {
      assert.deepEqual(upgraded[index].props, block.props, `${entry.slug} ${entry.locale}: migration must keep props`);
    });
  }
  assert.deepEqual(failures, []);
});

test('describes the six CMS blocks for the editor', () => {
  assert.deepEqual(registry.describe().map((block) => block.name), ['hero', 'cards', 'cta', 'code', 'image', 'rich-text']);
  for (const block of registry.describe()) assert.equal('migrations' in block, false);
});

const versioned = createBlockRegistry([defineBlock({
  name: 'note', label: 'Заметка', version: 3,
  fields: [{ name: 'body', label: 'Текст', type: 'text', required: true }],
  migrations: {
    1: (props) => ({ text: String(props.text ?? '').toUpperCase() }),
    2: (props) => ({ body: props.text }),
  },
})]);

test('upgrades old versions through the whole chain', () => {
  assert.deepEqual(versioned.upgrade({ type: 'note', version: 1, props: { text: 'hi' } }), {
    block: { type: 'note', version: 3, props: { body: 'HI' } }, known: true,
  });
  const { blocks, errors } = versioned.validate([{ type: 'note', version: 2, props: { text: 'x' } }]);
  assert.deepEqual(errors, {});
  assert.deepEqual(blocks, [{ type: 'note', version: 3, props: { body: 'x' } }]);
});

test('passes unknown and future blocks through untouched', () => {
  const unknown = { type: 'map', version: 1, props: { lat: 1 } };
  const future = { type: 'note', version: 9, props: { anything: true } };
  assert.deepEqual(versioned.upgrade(unknown), { block: unknown, known: false });
  assert.deepEqual(versioned.upgrade(future), { block: future, known: false });
  const { blocks, errors } = versioned.validate([unknown, future]);
  assert.deepEqual(errors, {});
  assert.deepEqual(blocks, [unknown, future]);
});

test('reports errors with block paths', () => {
  const { errors } = versioned.validate([
    { type: 'note', version: 3, props: { body: 'ok' } },
    { type: 'note', version: 3, props: {} },
    'broken',
    { type: 'note', version: 3, props: { body: 'x', extra: 1 } },
  ]);
  assert.deepEqual(Object.keys(errors).sort(), ['blocks.1.props.body', 'blocks.2', 'blocks.3.props']);
  assert.equal(versioned.validate('nope').errors.blocks !== undefined, true);
});

test('a failing migration is an explicit error', () => {
  const broken = createBlockRegistry([defineBlock({
    name: 'x', label: 'X', version: 2, fields: [],
    migrations: { 1: () => { throw new Error('boom'); } },
  })]);
  assert.throws(() => broken.upgrade({ type: 'x', version: 1, props: {} }), BlockMigrationError);
});

test('migrations never mutate the stored block', () => {
  const registry = createBlockRegistry([defineBlock({
    name: 'x', label: 'X', version: 3, fields: [],
    migrations: {
      1: (props) => { (props as { a?: number }).a = 1; return { ...props, b: 2 }; },
      2: (props) => { (props.nested as { n: number }).n = 9; throw new Error('boom'); },
    },
  })]);
  const failing = { type: 'x', version: 1, props: { nested: { n: 1 } } };
  const original = structuredClone(failing);
  assert.throws(() => registry.upgrade(failing), BlockMigrationError);
  assert.deepEqual(failing, original);

  const ok = createBlockRegistry([defineBlock({
    name: 'x', label: 'X', version: 2, fields: [],
    migrations: { 1: (props) => { (props.nested as { n: number }).n = 9; return props; } },
  })]);
  const block = { type: 'x', version: 1, props: { nested: { n: 1 } } };
  const before = structuredClone(block);
  const result = ok.upgrade(block);
  assert.deepEqual(block, before);
  assert.deepEqual(result.block.props, { nested: { n: 9 } });
});
