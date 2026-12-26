import { writable } from 'svelte/store';
import type { BuilderDocument, BuilderNode } from '../../../packages/block-kit/src/document.ts';
import { ApiFailure } from '../../../packages/admin/src/lib/api.ts';
import type { DocumentRecord } from '../src/store.ts';
import {
  apply, createHistory, endEdit, locate, redo, rename, runCommand, undo, type Command, type History, type LayoutCatalog,
} from './commands.ts';

export type DraftInput = { document: BuilderDocument; title: string; expectedRevision: number };
export type EditorTransport = {
  save: (input: DraftInput) => Promise<DocumentRecord>;
  publish: (expectedRevision: number) => Promise<DocumentRecord>;
};

type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
type SessionError = { message: string; fields?: Record<string, string> };

export function createEditorSession(
  record: DocumentRecord, transport: EditorTransport, blocks: LayoutCatalog, delay = 1000,
) {
  let history = createHistory(record.document, record.title);
  let acknowledged = record;
  let publishing = false;
  let inFlight: Promise<boolean> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let error: SessionError | null = null;
  let conflict = false;

  function differs(from: { document: BuilderDocument; title: string }) {
    return history.document !== from.document || history.title !== from.title;
  }

  function dirty() {
    // An in-flight save can still change the server after a local undo.
    return Boolean(inFlight) || differs(acknowledged);
  }

  function read() {
    const state: SaveState = conflict ? 'conflict' : inFlight ? 'saving' : error ? 'error' : dirty() ? 'dirty' : 'saved';
    return {
      history, state, dirty: dirty(), publishing, error,
      revision: acknowledged.revision, publishedRevision: acknowledged.publishedRevision,
    };
  }

  const store = writable(read());
  const emit = () => store.set(read());
  const cancelTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  function failed(cause: unknown) {
    if (cause instanceof ApiFailure) {
      conflict = cause.status === 409;
      error = { message: cause.message, fields: cause.fields };
    } else {
      error = { message: 'Не удалось выполнить запрос. Повторите попытку.' };
    }
    if (conflict) cancelTimer();
  }

  function saveDraft(): Promise<boolean> {
    if (disposed || conflict) return Promise.resolve(false);
    if (inFlight) return inFlight;
    if (!differs(acknowledged)) return Promise.resolve(true);
    const { document, title } = history;
    const input = { document, title, expectedRevision: acknowledged.revision };
    error = null;
    inFlight = Promise.resolve().then(async () => {
      let continueSaving = false;
      try {
        const response = await transport.save(input);
        // Keep the exact local snapshot. The server may normalize metadata.
        acknowledged = { ...response, document, title };
        continueSaving = true;
        return true;
      } catch (cause) {
        if (cause instanceof ApiFailure && (cause.status === 400 || cause.status === 413) && differs(input)) {
          // A validation response applies to the submitted snapshot. Save the newer one independently.
          continueSaving = true;
          return true;
        }
        failed(cause);
        return false;
      } finally {
        inFlight = undefined;
        emit();
        if (continueSaving && !publishing && timer === undefined && differs(acknowledged)) void saveDraft();
      }
    });
    emit();
    return inFlight;
  }

  function schedule() {
    cancelTimer();
    if (conflict || !dirty()) return;
    timer = setTimeout(() => {
      timer = undefined;
      void saveDraft();
    }, delay);
  }

  function change(next: History) {
    if (publishing || disposed || next === history) return;
    const contentChanged = differs(next);
    history = next;
    if (contentChanged) {
      if (!conflict) error = null;
      schedule();
    }
    emit();
  }

  async function flush() {
    cancelTimer();
    if (disposed || conflict) return false;
    while (dirty()) {
      if (!await saveDraft()) return false;
    }
    return true;
  }

  function knownVersion(node: BuilderNode) {
    return blocks.get(node.type)?.version === node.version;
  }

  function knownSubtree(node: BuilderNode): boolean {
    return knownVersion(node) && (node.children ?? []).every(knownSubtree);
  }

  function canChangeSubtree(id: string) {
    const source = locate(history.document.roots, id);
    return Boolean(source && knownSubtree(source.node) && knownAncestors(source.parentId));
  }

  function knownAncestors(id?: string) {
    while (id) {
      const parent = locate(history.document.roots, id);
      if (!parent || !knownVersion(parent.node)) return false;
      id = parent.parentId;
    }
    return true;
  }

  function permits(command: Command) {
    if (publishing || disposed) return false;
    if (command.kind === 'remove' || command.kind === 'duplicate') return canChangeSubtree(command.id);
    if (command.kind === 'insert') return knownAncestors(command.parentId);
    const source = locate(history.document.roots, command.id);
    if (!source || !knownAncestors(source.parentId)) return false;
    return command.kind === 'move' ? knownAncestors(command.parentId) : knownVersion(source.node);
  }

  return {
    subscribe: store.subscribe,
    canChangeSubtree,
    canApply: (command: Command) => permits(command) && apply(history.document, command, blocks) !== history.document,
    command(command: Command, group?: string) {
      // The server can only preserve unavailable data from the preceding revision.
      if (!permits(command)) return false;
      const next = runCommand(history, command, group, blocks);
      if (next === history) return false;
      change(next);
      return true;
    },
    select: (selectedId: string | null) => change({ ...endEdit(history), selectedId }),
    endEdit: () => change(endEdit(history)),
    rename: (title: string) => change(rename(history, title)),
    undo: () => change(undo(history)),
    redo: () => change(redo(history)),
    flush,
    async publish() {
      if (publishing || disposed || conflict) return false;
      publishing = true;
      emit();
      try {
        if (!await flush() || disposed) return false;
        const response = await transport.publish(acknowledged.revision);
        acknowledged = { ...response, document: history.document, title: history.title };
        error = null;
        return true;
      } catch (cause) {
        failed(cause);
        return false;
      } finally {
        publishing = false;
        emit();
      }
    },
    reload(next: DocumentRecord) {
      if (inFlight || publishing || disposed) return;
      cancelTimer();
      acknowledged = next;
      history = createHistory(next.document, next.title);
      conflict = false;
      error = null;
      emit();
    },
    dispose() {
      disposed = true;
      cancelTimer();
    },
  };
}

export type EditorSession = ReturnType<typeof createEditorSession>;
