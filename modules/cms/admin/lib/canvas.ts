import { writable } from 'svelte/store';
import {
  createHistory, editorCommands, redo, undo, type History, type LayoutCatalog,
} from '../../../../packages/admin/src/kit/builder/commands.ts';
import { fromCanvas, toCanvas } from '../../src/builder-adapter.ts';
import type { StoredBlock } from './blocks.ts';

export function createCanvasSession(
  blocks: readonly StoredBlock[], catalog: LayoutCatalog, onchange: (blocks: StoredBlock[]) => void,
) {
  let history = createHistory(toCanvas(blocks), '');
  const store = writable(history);
  function change(next: History) {
    if (next === history) return;
    if (next.document !== history.document) onchange(fromCanvas(next.document));
    history = next;
    store.set(history);
  }
  return {
    get history() { return history; },
    subscribe: store.subscribe,
    ...editorCommands(() => history, change, catalog, () => false, true),
    undo: () => change(undo(history)),
    redo: () => change(redo(history)),
  };
}
