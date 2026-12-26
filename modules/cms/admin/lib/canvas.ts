import { writable } from 'svelte/store';
import {
  createHistory, editorCommands, redo, undo, type History, type LayoutCatalog,
} from '../../../../packages/admin/src/kit/builder/commands.ts';
import { canonicalJson } from '../../../../packages/block-kit/src/canonical-json.ts';
import { fromCanvas, toCanvas } from '../../src/builder-adapter.ts';
import type { StoredBlock } from './blocks.ts';

export function createCanvasSession(
  blocks: readonly StoredBlock[], catalog: LayoutCatalog, onchange: (blocks: StoredBlock[]) => void,
  disabled: () => boolean = () => false,
) {
  let history = createHistory(toCanvas(blocks), '');
  const store = writable(history);
  function change(next: History) {
    if (next === history) return;
    if (next.document !== history.document) onchange(fromCanvas(next.document));
    history = next;
    store.set(history);
  }

  function acceptSaved(blocks: readonly StoredBlock[]) {
    const { document } = history;
    const previous = fromCanvas(document);
    // Saving can normalize props or migrate versions. It keeps the order and types of the submitted blocks.
    if (previous.length !== blocks.length || previous.some((block, index) => block.type !== blocks[index].type)) return;
    let updated = false;
    const roots = document.roots.map((root, index) => {
      const saved = blocks[index];
      if (canonicalJson(previous[index]) === canonicalJson(saved)) return root;
      updated = true;
      return { ...root, version: saved.version, props: structuredClone(saved.props) };
    });
    if (!updated && history.group === null) return;
    history = { ...history, document: updated ? { ...document, roots } : document, group: null };
    store.set(history);
  }

  return {
    get history() { return history; },
    subscribe: store.subscribe,
    ...editorCommands(() => history, change, catalog, disabled, true),
    acceptSaved,
    undo: () => { if (!disabled()) change(undo(history)); },
    redo: () => { if (!disabled()) change(redo(history)); },
  };
}
