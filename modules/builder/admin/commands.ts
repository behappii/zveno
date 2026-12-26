import type { BuilderDocument, BuilderNode } from '../../../packages/block-kit/src/document.ts';

type Destination = { parentId?: string; beforeId?: string };

export type Command =
  | ({ kind: 'insert'; node: BuilderNode } & Destination)
  | { kind: 'update'; id: string; props: BuilderNode['props'] }
  | ({ kind: 'move'; id: string } & Destination)
  | { kind: 'duplicate'; id: string; ids: readonly string[] }
  | { kind: 'remove'; id: string };

type Position = { node: BuilderNode; siblings: BuilderNode[]; path: string; parentId?: string };

export function locate(roots: BuilderNode[], id: string, parentId?: string, base = 'roots'): Position | undefined {
  for (const [index, node] of roots.entries()) {
    const path = `${base}.${index}`;
    if (node.id === id) return { node, siblings: roots, parentId, path };
    const child = node.children && locate(node.children, id, node.id, `${path}.children`);
    if (child) return child;
  }
}

export function subtreeIds(node: BuilderNode): string[] {
  return [node.id, ...(node.children ?? []).flatMap(subtreeIds)];
}

function editSiblings(
  document: BuilderDocument, parentId: string | undefined, edit: (nodes: BuilderNode[]) => BuilderNode[],
): BuilderDocument {
  if (parentId === undefined) {
    const roots = edit(document.roots);
    return roots === document.roots ? document : { ...document, roots };
  }
  const parent = locate(document.roots, parentId);
  if (!parent) return document;
  const previous = parent.node.children ?? [];
  const children = edit(previous);
  if (children === previous) return document;
  return editSiblings(document, parent.parentId, (siblings) => siblings.map((node) =>
    node.id === parentId ? { ...node, children } : node));
}

function insert(document: BuilderDocument, node: BuilderNode, { parentId, beforeId }: Destination) {
  return editSiblings(document, parentId, (siblings) => {
    const index = beforeId === undefined ? siblings.length : siblings.findIndex(({ id }) => id === beforeId);
    if (index < 0) return siblings;
    return [...siblings.slice(0, index), node, ...siblings.slice(index)];
  });
}

function remove(document: BuilderDocument, { node, parentId }: Position) {
  return editSiblings(document, parentId, (siblings) => siblings.filter(({ id }) => id !== node.id));
}

function duplicate(node: BuilderNode, ids: Iterator<string>): BuilderNode {
  const id = ids.next().value;
  return {
    ...node, id, props: structuredClone(node.props),
    ...(node.children && { children: node.children.map((child) => duplicate(child, ids)) }),
  };
}

function fresh(document: BuilderDocument, ids: readonly string[]) {
  return new Set(ids).size === ids.length && ids.every((id) => !locate(document.roots, id));
}

export function apply(document: BuilderDocument, command: Command): BuilderDocument {
  if (command.kind === 'insert') {
    return fresh(document, subtreeIds(command.node)) ? insert(document, command.node, command) : document;
  }
  const source = locate(document.roots, command.id);
  if (!source) return document;
  const { node, siblings, parentId } = source;
  const index = siblings.indexOf(node);
  const nextId = siblings[index + 1]?.id;
  switch (command.kind) {
    case 'update': {
      const keys = Object.keys(command.props);
      if (keys.length === Object.keys(node.props).length
        && keys.every((key) => Object.hasOwn(node.props, key) && Object.is(command.props[key], node.props[key]))) {
        return document;
      }
      return editSiblings(document, parentId, (items) => items.map((item) =>
        item === node ? { ...item, props: command.props } : item));
    }
    case 'remove':
      return remove(document, source);
    case 'duplicate':
      if (command.ids.length !== subtreeIds(node).length || !fresh(document, command.ids)) return document;
      return insert(document, duplicate(node, command.ids.values()), { parentId, beforeId: nextId });
    case 'move': {
      if (command.parentId === parentId && command.beforeId === nextId) return document;
      if (command.beforeId === node.id || (command.parentId && locate([node], command.parentId))) return document;
      const withoutNode = remove(document, source);
      const moved = insert(withoutNode, node, command);
      return moved === withoutNode ? document : moved;
    }
  }
}

type Snapshot = { document: BuilderDocument; title: string; selectedId: string | null };
export type History = Snapshot & { past: Snapshot[]; future: Snapshot[]; group: string | null };

export function createHistory(document: BuilderDocument, title: string): History {
  return { document, title, selectedId: null, past: [], future: [], group: null };
}

function snapshot({ document, title, selectedId }: History): Snapshot {
  return { document, title, selectedId };
}

function record(history: History, next: Snapshot, group: string | null): History {
  return {
    ...next, group, future: [],
    past: group !== null && history.group === group ? history.past : [...history.past.slice(-99), snapshot(history)],
  };
}

export function runCommand(history: History, command: Command, group: string | null = null): History {
  const document = apply(history.document, command);
  if (document === history.document) return history;
  let { selectedId } = history;
  if (command.kind === 'insert') selectedId = command.node.id;
  if (command.kind === 'duplicate') selectedId = command.ids[0];
  if (command.kind === 'move') selectedId = command.id;
  if (selectedId && !locate(document.roots, selectedId)) selectedId = null;
  return record(history, { ...snapshot(history), document, selectedId }, group);
}

export function rename(history: History, title: string): History {
  return title === history.title ? history : record(history, { ...snapshot(history), title }, 'title');
}

export function endEdit(history: History): History {
  return history.group === null ? history : { ...history, group: null };
}

export function undo(history: History): History {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { ...previous, past: history.past.slice(0, -1), future: [snapshot(history), ...history.future], group: null };
}

export function redo(history: History): History {
  const [next, ...future] = history.future;
  if (!next) return history;
  return { ...next, past: [...history.past, snapshot(history)], future, group: null };
}
