import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvasSession } from '../modules/cms/admin/lib/canvas.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { collectBlocks } from '../packages/block-kit/src/catalog.ts';
import { MAX_NODES } from '../packages/block-kit/src/layout.ts';

test('existing CMS entries can be reordered and shortened above the builder node limit', () => {
  const catalog = collectBlocks([createCmsModule()]);
  const entries = Array.from({ length: MAX_NODES + 2 }, (_, index) => ({
    type: 'hero', version: 1, props: { title: String(index) },
  }));
  const editor = createCanvasSession(entries, catalog, () => {});
  const { id } = editor.history.document.roots[0];
  const move = { kind: 'move', id } as const;
  assert.ok(editor.canApply(move));
  assert.ok(editor.command(move));
  assert.equal(editor.history.document.roots.at(-1)?.id, id);
  assert.ok(editor.command({ kind: 'remove', id }));
  assert.equal(editor.history.document.roots.length, MAX_NODES + 1);
  editor.undo();
  assert.equal(editor.history.document.roots.length, MAX_NODES + 2);
});
