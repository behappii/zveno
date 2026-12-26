import type { BuilderDocument, BuilderNode } from '../../../../block-kit/src/document.ts';
import {
  allowsChildType, isBuilderStyle, isLayoutBlock, layoutChildCountIssue, MAX_DEPTH, MAX_NODES,
} from '../../../../block-kit/src/layout.ts';

export type Destination = { parentId?: string; beforeId?: string };
export type LayoutCatalog = ReadonlyMap<string, { version: number; container?: boolean }>;

export type Command =
  | ({ kind: 'insert'; node: BuilderNode } & Destination)
  | { kind: 'update'; id: string; props: BuilderNode['props'] }
  | { kind: 'style'; id: string; style: BuilderNode['style'] }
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
    ...(node.style && { style: { ...node.style } }),
    ...(node.children && { children: node.children.map((child) => duplicate(child, ids)) }),
  };
}

function fresh(document: BuilderDocument, ids: readonly string[]) {
  const taken = new Set(document.roots.flatMap(subtreeIds).map((id) => id.toLowerCase()));
  return ids.every((id) => {
    const key = id.toLowerCase();
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

export function isContainer(node: BuilderNode, blocks?: LayoutCatalog): boolean {
  const definition = blocks?.get(node.type);
  return blocks ? definition?.version === node.version && definition.container === true : isLayoutBlock(node.type);
}

function canInsert(document: BuilderDocument, parentId: string | undefined, blocks?: LayoutCatalog) {
  if (parentId === undefined) return true;
  const target = locate(document.roots, parentId);
  return Boolean(target && isContainer(target.node, blocks));
}

function validLayout(document: BuilderDocument, blocks?: LayoutCatalog) {
  let count = 0;
  function visit(nodes: BuilderNode[], depth: number, parentType?: string, opaque = false): boolean {
    count += nodes.length;
    if (nodes.length && (depth > MAX_DEPTH || count > MAX_NODES)) return false;
    return nodes.every((node) => {
      if (!opaque && !allowsChildType(parentType, node.type)) return false;
      if (node.style !== undefined && !isBuilderStyle(node.style)) return false;
      const definition = blocks?.get(node.type);
      const known = definition ? node.version <= definition.version : !blocks && isLayoutBlock(node.type);
      const children = node.children ?? [];
      const nextOpaque = opaque || !known;
      if (!nextOpaque && layoutChildCountIssue(node.type, children.length, definition?.container ?? isLayoutBlock(node.type))) {
        return false;
      }
      return visit(children, depth + 1, node.type, nextOpaque);
    });
  }
  return visit(document.roots, 1);
}

function editDocument(document: BuilderDocument, command: Command, blocks?: LayoutCatalog): BuilderDocument {
  if (command.kind === 'insert') {
    return canInsert(document, command.parentId, blocks) && fresh(document, subtreeIds(command.node))
      ? insert(document, command.node, command) : document;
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
    case 'style': {
      if (command.style !== undefined && !isBuilderStyle(command.style)) return document;
      const style = command.style && Object.keys(command.style).length ? command.style : undefined;
      if (style?.gap === node.style?.gap && style?.align === node.style?.align && style?.tone === node.style?.tone) {
        return document;
      }
      return editSiblings(document, parentId, (items) => items.map((item) => {
        if (item !== node) return item;
        const { style: _previous, ...rest } = item;
        return style ? { ...rest, style } : rest;
      }));
    }
    case 'remove':
      return remove(document, source);
    case 'duplicate':
      if (command.ids.length !== subtreeIds(node).length || !fresh(document, command.ids)) return document;
      return insert(document, duplicate(node, command.ids.values()), { parentId, beforeId: nextId });
    case 'move': {
      if (command.parentId === parentId && command.beforeId === nextId) return document;
      if (command.beforeId === node.id || (command.parentId && locate([node], command.parentId))) return document;
      if (!canInsert(document, command.parentId, blocks)) return document;
      const withoutNode = remove(document, source);
      const moved = insert(withoutNode, node, command);
      return moved === withoutNode ? document : moved;
    }
  }
}

export function apply(document: BuilderDocument, command: Command, blocks?: LayoutCatalog, flat = false): BuilderDocument {
  const next = editDocument(document, command, blocks);
  if (next === document || command.kind === 'update' || command.kind === 'style') return next;
  // Flat CMS entries use their own storage limits and cannot contain layout blocks.
  if (flat) return next.roots.every(node => !node.children && !node.style) ? next : document;
  return validLayout(next, blocks) ? next : document;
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

export function runCommand(
  history: History, command: Command, group: string | null = null, blocks?: LayoutCatalog, flat = false,
): History {
  const document = apply(history.document, command, blocks, flat);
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


// The host supplies persistence: builder autosaves drafts, CMS updates its local form.
export function editorCommands(
  read: () => History, change: (next: History) => void, blocks: LayoutCatalog,
  disabled: () => boolean, flat = false,
) {
  function knownVersion(node: BuilderNode) {
    return blocks.get(node.type)?.version === node.version;
  }

  function knownSubtree(node: BuilderNode): boolean {
    return knownVersion(node) && (node.children ?? []).every(knownSubtree);
  }

  function canChangeSubtree(id: string) {
    const source = locate(read().document.roots, id);
    return Boolean(source && knownSubtree(source.node) && knownAncestors(source.parentId));
  }

  function knownAncestors(id?: string) {
    while (id) {
      const parent = locate(read().document.roots, id);
      if (!parent || !knownVersion(parent.node)) return false;
      id = parent.parentId;
    }
    return true;
  }

  function permits(command: Command) {
    if (disabled()) return false;
    if (flat) {
      if (command.kind === 'style') return false;
      if (command.kind === 'insert' && (!knownVersion(command.node) || command.node.children || command.node.style)) return false;
      if ((command.kind === 'move' || command.kind === 'insert') && command.parentId !== undefined) return false;
    }
    if (command.kind === 'remove' || command.kind === 'duplicate') return canChangeSubtree(command.id);
    if (command.kind === 'insert') return knownAncestors(command.parentId);
    const source = locate(read().document.roots, command.id);
    if (!source || !knownAncestors(source.parentId)) return false;
    return command.kind === 'move' ? knownAncestors(command.parentId) : knownVersion(source.node);
  }

  return {
    getHistory: read,
    canChangeSubtree,
    canApply: (command: Command) => permits(command) && apply(read().document, command, blocks, flat) !== read().document,
    command(command: Command, group?: string) {
      // The server can only preserve unavailable data from the preceding revision.
      if (!permits(command)) return false;
      const history = read();
      const next = runCommand(history, command, group, blocks, flat);
      if (next === history) return false;
      change(next);
      return true;
    },
    select: (selectedId: string | null) => change({ ...endEdit(read()), selectedId }),
    endEdit: () => change(endEdit(read())),
  };
}

export type EditorCommands = ReturnType<typeof editorCommands>;
export type Width = 'auto' | '390' | '768' | '1280';
