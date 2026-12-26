import assert from 'node:assert/strict';
import test from 'node:test';
import { get } from 'svelte/store';
import type { BuilderBlock, Catalog } from '../packages/block-kit/src/catalog.ts';
import {
  prepareDocumentForWrite, validateDocument, type BuilderDocument, type BuilderNode,
} from '../packages/block-kit/src/document.ts';
import { apply, createHistory, runCommand, subtreeIds, undo } from '../modules/builder/admin/commands.ts';
import { createEditorSession } from '../modules/builder/admin/session.ts';
import { builderBlocks, builderComponents } from '../modules/builder/src/blocks.ts';

const id = (n: number) => `f89ba83d-f83a-4f20-9f8c-${String(n).padStart(12, '0')}`;
const heading = (n: number): BuilderNode => ({ id: id(n), type: 'builder/heading', version: 1, props: { text: 'Heading' } });
const group = (n: number, kind: string, ...children: BuilderNode[]): BuilderNode => ({
  id: id(n), type: `builder/${kind}`, version: 1, props: {}, children,
});
const doc = (...roots: BuilderNode[]): BuilderDocument => ({ schemaVersion: 1, roots });
const catalog: Catalog = new Map<string, BuilderBlock>(builderBlocks.map((block) => [`builder/${block.name}`, block]));

test('registers structural components and accepts responsive layouts with enumerated style settings', () => {
  for (const name of ['section', 'columns', 'column'] as const) {
    assert.ok(catalog.get(`builder/${name}`)?.container);
    assert.ok(builderComponents[name]);
  }
  const tree = doc(
    { ...group(1, 'section', group(2, 'columns', group(3, 'column', heading(5)), group(4, 'column'))),
      style: { gap: 'md', tone: 'muted' } },
    { ...heading(6), style: { align: 'center' } },
  );
  assert.deepEqual(prepareDocumentForWrite(tree, catalog), tree);
});

test('rejects invalid layout placement, column count and style settings at the document boundary', () => {
  const invalid = [
    doc(group(1, 'column')),
    doc(group(1, 'section', group(2, 'column'))),
    doc(group(1, 'columns')),
    doc(group(1, 'columns', group(2, 'column'))),
    doc(group(1, 'columns', group(2, 'column'), heading(3))),
    doc(group(1, 'columns', ...[2, 3, 4, 5, 6].map((n) => group(n, 'column')))),
    doc({ ...heading(1), style: { gap: '1px' } } as unknown as BuilderNode),
    doc({ ...heading(1), style: { align: 'center', css: 'display: none' } } as unknown as BuilderNode),
    doc({ ...heading(1), style: null } as unknown as BuilderNode),
  ];
  assert.ok(invalid.every((tree) => validateDocument(tree, catalog).length > 0));
});

test('commands use the layout rules, leaving the document and history intact for invalid moves', () => {
  const tree = doc(
    group(1, 'section', group(2, 'columns', group(3, 'column', heading(5)), group(4, 'column'))),
    group(6, 'section', heading(7)),
  );
  const history = createHistory(tree, 'Page');
  for (const command of [
    { kind: 'move', id: id(1), parentId: id(3) },
    { kind: 'move', id: id(3), parentId: id(6) },
    { kind: 'move', id: id(7), parentId: id(2) },
    { kind: 'move', id: id(7), parentId: id(5) },
    { kind: 'insert', node: group(8, 'columns'), parentId: id(6) },
    { kind: 'remove', id: id(3) },
  ] as const) {
    assert.equal(apply(tree, command), tree);
    assert.equal(runCommand(history, command), history);
  }
  const moved = runCommand(history, { kind: 'move', id: id(7), parentId: id(3), beforeId: id(5) });
  assert.deepEqual(moved.document.roots[0].children?.[0].children?.[0].children?.map((node) => node.id), [id(7), id(5)]);
  assert.deepEqual(validateDocument(moved.document, catalog), []);
  assert.equal(undo(moved).document, tree);
});

test('checks both column counts for a transfer and creates fresh IDs when duplicating a subtree', () => {
  const tree = doc(
    group(1, 'columns', group(2, 'column', heading(3)), group(4, 'column'), group(5, 'column')),
    group(6, 'columns', group(7, 'column'), group(8, 'column')),
  );
  const transfer = apply(tree, { kind: 'move', id: id(2), parentId: id(6), beforeId: id(8) });
  assert.deepEqual(transfer.roots.map((root) => root.children?.map((node) => node.id)), [
    [id(4), id(5)], [id(7), id(2), id(8)],
  ]);
  assert.deepEqual(validateDocument(transfer, catalog), []);
  assert.equal(apply(transfer, { kind: 'move', id: id(4), parentId: id(6) }), transfer);
  const ids = [9, 10, 11, 12, 13].map(id);
  const duplicated = apply(tree, { kind: 'duplicate', id: id(1), ids });
  assert.deepEqual(subtreeIds(duplicated.roots[1]), ids);
  const allIds = duplicated.roots.flatMap(subtreeIds);
  assert.equal(new Set(allIds).size, allIds.length);
  assert.deepEqual(validateDocument(duplicated, catalog), []);
  const full = apply(tree, { kind: 'duplicate', id: id(2), ids: [id(20), id(21)] });
  assert.equal(full.roots[0].children?.length, 4);
  assert.equal(apply(full, { kind: 'duplicate', id: id(4), ids: [id(22)] }), full);
});

test('invalid layout commands do not mark a draft dirty or trigger a save', () => {
  const document = doc(group(1, 'columns', group(2, 'column'), group(3, 'column')));
  const session = createEditorSession({
    id: 1, kind: 'page', key: 'page', locale: 'ru', title: 'Page', revision: 1, publishedRevision: null, document,
  }, {
    async save() { throw new Error('Unexpected save'); },
    async publish() { throw new Error('Unexpected publish'); },
  }, catalog);
  try {
    const before = get(session);
    session.command({ kind: 'move', id: id(2) });
    assert.equal(get(session), before);
    assert.equal(get(session).dirty, false);
  } finally {
    session.dispose();
  }
});

test('style edits use only recognized settings and can be reverted to the theme defaults', () => {
  const tree = doc(group(1, 'section', heading(2)));
  const initial = createHistory(tree, 'Page');
  const styled = runCommand(initial, { kind: 'style', id: id(1), style: { tone: 'accent', gap: 'none' } });
  assert.deepEqual(styled.document.roots[0].style, { tone: 'accent', gap: 'none' });
  assert.deepEqual(validateDocument(styled.document, catalog), []);
  assert.equal(undo(styled).document, tree);
  const invalid = { align: 'center', css: 'background: maroon' } as unknown as BuilderNode['style'];
  assert.equal(runCommand(styled, { kind: 'style', id: id(1), style: invalid }), styled);
  const reset = runCommand(styled, { kind: 'style', id: id(1), style: {} });
  assert.deepEqual(reset.document, tree);
});
