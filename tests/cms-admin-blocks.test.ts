import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearBlockErrors, errorsFor, fromEditorBlocks, moveItem, newBlock, reconcileKeys, removeItem, richTextSummary, toEditorBlocks,
  type BlockInfo,
} from '../modules/cms/admin/lib/blocks.ts';
import { blockTone } from '../modules/cms/admin/lib/labels.ts';

const infos: BlockInfo[] = [
  { name: 'cta', label: 'Призыв', version: 2, fields: [{ name: 'title', label: 'Заголовок', type: 'text' }] },
];

test('marks known current blocks editable and keeps others read-only', () => {
  const list = toEditorBlocks([
    { type: 'cta', version: 2, props: { title: 'A' } },
    { type: 'cta', version: 3, props: { title: 'B' } },
    { type: 'map', version: 1, props: {} },
  ], infos);
  assert.deepEqual(list.map((b) => b.editable), [true, false, false]);
  assert.equal(new Set(list.map((b) => b.key)).size, 3);
});

test('creates, moves and removes without mutating', () => {
  const a = newBlock(infos[0]);
  assert.deepEqual([a.type, a.version, a.props, a.editable], ['cta', 2, {}, true]);
  const list = [1, 2, 3];
  assert.deepEqual(moveItem(list, 0, 1), [2, 1, 3]);
  assert.deepEqual(moveItem(list, 0, -1), [1, 2, 3]);
  assert.deepEqual(moveItem(list, 2, 1), [1, 2, 3]);
  assert.deepEqual(removeItem(list, 1), [1, 3]);
  assert.deepEqual(list, [1, 2, 3]);
});

test('serialises back to stored blocks and keeps read-only ones byte-equal', () => {
  const stored = [
    { type: 'cta', version: 2, props: { title: 'A' } },
    { type: 'map', version: 1, props: { lat: 1, nested: { x: [1] } } },
  ];
  assert.deepEqual(fromEditorBlocks(toEditorBlocks(stored, infos)), stored);
});

test('picks errors of one block and one group item', () => {
  const errors = { 'blocks.1.props.title': 'A', 'blocks.1.props.items.0.text': 'B', 'blocks.10.props.x': 'C', title: 'D' };
  assert.deepEqual(errorsFor(errors, 'blocks.1.props'), { title: 'A', 'items.0.text': 'B' });
  assert.deepEqual(errorsFor(errors, 'blocks.1.props.items.0'), { text: 'B' });
});

test('summarises rich text and maps tones', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Привет, ' }, { type: 'text', text: 'мир' }] }] };
  assert.equal(richTextSummary(doc), 'Привет, мир');
  assert.equal(richTextSummary({ type: 'doc' }), '');
  assert.equal(richTextSummary(doc, 5), 'Приве…');
  assert.deepEqual(['hero', 'rich-text', 'image', 'cards'].map(blockTone), ['blue', 'violet', 'cyan', 'gray']);
});

test('clears only block errors', () => {
  const errors = { title: 'T', slug: 'S', 'data.x': 'D', blocks: 'B', 'blocks.0': 'B0', 'blocks.1.props.items.0.text': 'B1', blocksish: 'K' };
  assert.deepEqual(clearBlockErrors(errors), { title: 'T', slug: 'S', 'data.x': 'D', blocksish: 'K' });
  assert.equal('blocks' in errors, true);
});

test('keeps group item keys aligned with items', () => {
  const keys = reconcileKeys([], 3);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 3);
  assert.deepEqual(reconcileKeys(keys, 3), keys);
  assert.deepEqual(reconcileKeys(keys, 2), keys.slice(0, 2));
  const grown = reconcileKeys(keys, 4);
  assert.deepEqual(grown.slice(0, 3), keys);
  assert.equal(new Set(grown).size, 4);
  assert.deepEqual(moveItem(keys, 0, 1), [keys[1], keys[0], keys[2]]);
  assert.deepEqual(removeItem(keys, 1), [keys[0], keys[2]]);
});

test('rich text field gets the first error at the field or below it', async () => {
  const { errorForField } = await import('../modules/cms/admin/lib/blocks.ts');
  const errors = { 'doc.content.0.type': 'A', 'doc.content.1.type': 'B', 'docs': 'C', title: 'D' };
  assert.equal(errorForField(errors, 'doc'), 'A');
  assert.equal(errorForField({ doc: 'X', 'doc.content': 'Y' }, 'doc'), 'X');
  assert.equal(errorForField(errors, 'docs'), 'C');
  assert.equal(errorForField(errors, 'missing'), null);
});
