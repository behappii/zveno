import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { createCatalogRegistry, type Catalog } from './catalog.ts';
import { BlockMigrationError, type StoredBlock } from './registry.ts';
import { allowsChildType, isBuilderStyle, layoutChildCountIssue, MAX_DEPTH, MAX_NODES, type BuilderStyle } from './layout.ts';

export type BuilderNode = {
  id: string;
  type: string;
  version: number;
  props: Record<string, unknown>;
  children?: BuilderNode[];
  style?: BuilderStyle;
};

export type BuilderDocument = {
  schemaVersion: 1;
  roots: BuilderNode[];
};

export type Issue = { nodeId?: string; path: string; code: string };

export const MAX_BUILDER_DOCUMENT_BYTES = 512 * 1024;
const uuid = z.uuid();
const blockType = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;
// PostgreSQL JSONB rejects NUL and unpaired surrogates.
const invalidJsonString = /[\u0000\uD800-\uDFFF]/u;
const documentKeys = new Set(['schemaVersion', 'roots']);
const nodeKeys = new Set(['id', 'type', 'version', 'props', 'children', 'style']);

export class BuilderDocumentError extends Error {
  constructor(readonly issues: Issue[]) {
    super('Invalid builder document');
    this.name = 'BuilderDocumentError';
  }
}

function fail(code: string, location: Omit<Issue, 'code'>): never {
  throw new BuilderDocumentError([{ ...location, code }]);
}

type JsonFrame = {
  owner: object;
  keys: string[];
  next: number;
  array: boolean;
};

// Bound the serialized JSON before cloning, comparing, or running block schemas.
// Props may have their own nested JSON that is independent of the block tree depth.
function serializeJson(input: unknown, location: Omit<Issue, 'code'>, sortKeys = false): string {
  const chunks: string[] = [];
  const frames: JsonFrame[] = [];
  const ancestors = new Set<object>();
  let bytes = 0;

  function append(text: string) {
    bytes += Buffer.byteLength(text);
    if (bytes > MAX_BUILDER_DOCUMENT_BYTES) fail('document_too_large', location);
    chunks.push(text);
  }

  function appendQuoted(value: string) {
    if (value.length > MAX_BUILDER_DOCUMENT_BYTES - bytes) fail('document_too_large', location);
    if (invalidJsonString.test(value)) fail('invalid_json', location);
    append(JSON.stringify(value));
  }

  function appendValue(value: unknown) {
    if (typeof value === 'string') {
      appendQuoted(value);
      return;
    }
    if (value === null || typeof value === 'boolean'
      || (typeof value === 'number' && Number.isFinite(value))) {
      append(JSON.stringify(value));
      return;
    }
    if (typeof value !== 'object' || value === null || ancestors.has(value)) fail('invalid_json', location);
    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
      fail('invalid_json', location);
    }

    const keys = Reflect.ownKeys(value);
    if (!keys.every((key): key is string => typeof key === 'string' && key !== '__proto__')) {
      fail('invalid_json', location);
    }
    if (array) {
      if (keys.length !== value.length + 1) fail('invalid_json', location);
      keys.pop(); // The own length property follows the indices of a dense array.
    } else if (sortKeys) {
      keys.sort();
    }
    append(array ? '[' : '{');
    ancestors.add(value);
    frames.push({ owner: value, keys, next: 0, array });
  }

  appendValue(input);
  while (frames.length > 0) {
    const frame = frames[frames.length - 1];
    if (frame.next === frame.keys.length) {
      append(frame.array ? ']' : '}');
      frames.pop();
      ancestors.delete(frame.owner);
      continue;
    }
    const index = frame.next++;
    const key = frame.keys[index];
    if (frame.array && key !== String(index)) fail('invalid_json', location);
    const descriptor = Object.getOwnPropertyDescriptor(frame.owner, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) fail('invalid_json', location);

    if (index > 0) append(',');
    if (!frame.array) {
      appendQuoted(key);
      append(':');
    }
    appendValue(descriptor.value);
  }
  return chunks.join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readDocument(value: unknown) {
  const json = serializeJson(value, { path: '' });
  if (!isRecord(value) || Object.keys(value).some((key) => !documentKeys.has(key))) {
    fail('invalid_document', { path: '' });
  }
  if (value.schemaVersion !== 1) fail('unsupported_schema_version', { path: 'schemaVersion' });
  if (!Array.isArray(value.roots)) fail('invalid_document', { path: 'roots' });

  const pending: { list: unknown[]; path: string; depth: number }[] = [
    { list: value.roots, path: 'roots', depth: 1 },
  ];
  const nodes = new Map<string, BuilderNode>();
  for (const { list, path, depth } of pending) {
    if (list.length === 0) continue;
    if (depth > MAX_DEPTH) fail('too_deep', { path });
    if (nodes.size + list.length > MAX_NODES) fail('too_many_nodes', { path });
    for (const [index, raw] of list.entries()) {
      const location = `${path}.${index}`;
      if (!isRecord(raw) || Object.keys(raw).some((key) => !nodeKeys.has(key))) {
        fail('invalid_node', { path: location });
      }
      const id = uuid.safeParse(raw.id);
      if (!id.success) fail('invalid_id', { path: `${location}.id` });
      const nodeId = id.data;
      const key = nodeId.toLowerCase();
      if (nodes.has(key)) fail('duplicate_id', { nodeId, path: `${location}.id` });
      if (typeof raw.type !== 'string' || !blockType.test(raw.type)) {
        fail('invalid_type', { nodeId, path: `${location}.type` });
      }
      if (typeof raw.version !== 'number' || !Number.isSafeInteger(raw.version) || raw.version < 1) {
        fail('invalid_version', { nodeId, path: `${location}.version` });
      }
      if (!isRecord(raw.props)) fail('invalid_props', { nodeId, path: `${location}.props` });
      if (raw.style !== undefined && !isBuilderStyle(raw.style)) {
        fail('invalid_style', { nodeId, path: `${location}.style` });
      }
      if (raw.children !== undefined) {
        if (!Array.isArray(raw.children)) fail('invalid_children', { nodeId, path: `${location}.children` });
        pending.push({ list: raw.children, path: `${location}.children`, depth: depth + 1 });
      }
      nodes.set(key, raw as BuilderNode);
    }
  }
  return { json, nodes };
}

// Both operations work on copies. Validation requires a trusted original for unavailable nodes.
function prepareNodes(
  document: BuilderDocument,
  catalog: Catalog,
  unavailableOriginals?: ReadonlyMap<string, BuilderNode>,
): Issue[] {
  const registry = createCatalogRegistry(catalog);
  const issues: Issue[] = [];
  function visit(nodes: BuilderNode[], parent: string, parentType?: string) {
    for (const [index, node] of nodes.entries()) {
      const { id: nodeId, type, version, props, children } = node;
      const path = `${parent}.${index}`;
      const definition = catalog.get(type);
      const original = unavailableOriginals?.get(nodeId.toLowerCase());
      if (!allowsChildType(parentType, type)) {
        issues.push({ nodeId, path: `${path}.type`, code: 'invalid_placement' });
        continue;
      }
      if (original || !definition || version > definition.version) {
        // Keep unavailable subtrees opaque, even when some children have known types.
        if (unavailableOriginals
          && (!original || serializeJson(node, { nodeId, path }, true) !== serializeJson(original, { nodeId, path }, true))) {
          issues.push({ nodeId, path, code: 'unknown_block' });
        }
        continue;
      }
      const countIssue = layoutChildCountIssue(type, children?.length ?? 0, Boolean(definition.container));
      if (countIssue) {
        issues.push({ nodeId, path: `${path}.children`, code: countIssue });
        continue;
      }
      let block: StoredBlock;
      try {
        block = registry.upgrade({ type, version, props }).block;
      } catch (error) {
        if (!unavailableOriginals || !(error instanceof BlockMigrationError)) throw error;
        issues.push({ nodeId, path, code: 'migration_failed' });
        continue;
      }
      if (block.version !== version) serializeJson(block.props, { nodeId, path: `${path}.props` });
      const checked = registry.validate([block]);
      for (const errorPath of Object.keys(checked.errors)) {
        issues.push({ nodeId, path: path + errorPath.slice('blocks.0'.length), code: 'invalid_props' });
      }
      const prepared = checked.blocks[0];
      if (prepared) {
        node.version = prepared.version;
        node.props = prepared.props;
      }
      if (children) visit(children, `${path}.children`, type);
    }
  }
  visit(document.roots, 'roots');
  if (issues.length === 0) serializeJson(document, { path: '' });
  return issues;
}

export function prepareDocumentForWrite(next: unknown, catalog: Catalog, previous?: BuilderDocument): BuilderDocument {
  const { json } = readDocument(next);
  const unavailableOriginals = new Map<string, BuilderNode>();
  if (previous) {
    for (const [id, node] of readDocument(previous).nodes) {
      const definition = catalog.get(node.type);
      if (!definition || node.version > definition.version) unavailableOriginals.set(id, node);
    }
  }
  const document = JSON.parse(json) as BuilderDocument;
  const issues = prepareNodes(document, catalog, unavailableOriginals);
  if (issues.length > 0) throw new BuilderDocumentError(issues);
  return document;
}

export function validateDocument(next: unknown, catalog: Catalog, previous?: BuilderDocument): Issue[] {
  try {
    prepareDocumentForWrite(next, catalog, previous);
    return [];
  } catch (error) {
    if (error instanceof BuilderDocumentError) return error.issues;
    throw error;
  }
}

export function prepareDocument(doc: BuilderDocument, catalog: Catalog): BuilderDocument {
  const { json } = readDocument(doc);
  const document = JSON.parse(json) as BuilderDocument;
  const issues = prepareNodes(document, catalog);
  if (issues.length > 0) throw new BuilderDocumentError(issues);
  return document;
}
