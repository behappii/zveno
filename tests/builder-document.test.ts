import assert from 'node:assert/strict';
import test from 'node:test';
import type { BuilderBlock, Catalog } from '../packages/block-kit/src/catalog.ts';
import {
  type BuilderDocument,
  type BuilderNode,
  prepareDocument,
  validateDocument,
} from '../packages/block-kit/src/document.ts';

const catalog: Catalog = new Map<string, BuilderBlock>([
  ['demo/group', { name: 'group', label: 'Group', category: 'Layout', version: 1, fields: [], container: true }],
  ['demo/note', {
    name: 'note', label: 'Note', category: 'Text', version: 2,
    fields: [{ type: 'text', name: 'body', label: 'Body', required: true }],
    migrations: { 1: (props) => ({ body: String(props.text).toUpperCase() }) },
  }],
  ['demo/payload', {
    name: 'payload', label: 'Payload', category: 'Text', version: 1,
    fields: [{ type: 'textarea', name: 'body', label: 'Body', maxLength: 512 * 1024 }],
  }],
  ['demo/link', {
    name: 'link', label: 'Link', category: 'Text', version: 1,
    fields: [{ type: 'url', name: 'href', label: 'URL', required: true }],
  }],
]);

const node = (index: number, patch: Partial<BuilderNode> = {}): BuilderNode => ({
  id: `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`,
  type: 'demo/note', version: 2, props: { body: 'Note' },
  ...patch,
});
const document = (...roots: BuilderNode[]): BuilderDocument => ({ schemaVersion: 1, roots });

test('preserves an unchanged disabled subtree by ID after moving it', () => {
  const disabled = node(1, {
    type: 'disabled/group', version: 1, props: { size: 2, color: 'blue' },
    children: [node(2, { version: 1, props: { text: 'still old' } })],
  });
  const original = document(disabled, node(3));
  const copy = document(node(3, { props: { body: 'Edited' } }), {
    ...structuredClone(disabled), props: { color: 'blue', size: 2 },
  });
  assert.deepEqual(validateDocument(copy, catalog, original), []);
  assert.deepEqual(prepareDocument(copy, catalog), copy);
});

test('rejects new unknown nodes and changes anywhere in a retained unknown subtree', () => {
  const disabled = node(1, {
    type: 'disabled/group', version: 1, props: { size: 2 }, children: [node(2)],
  });
  const original = document(disabled);
  const changedProps = { ...disabled, props: { size: 3 } };
  const changedChild = { ...disabled, children: [node(2, { props: { body: 'Edited' } })] };
  const copied = { ...disabled, id: node(3).id };
  const changedType = node(1);
  for (const candidate of [changedProps, changedChild, copied, changedType]) {
    assert.deepEqual(validateDocument(document(candidate), catalog, original), [
      { nodeId: candidate.id, code: 'unknown_block', path: 'roots.0' },
    ]);
  }
  assert.deepEqual(validateDocument(document(), catalog, original), []);
});

test('treats a future version as unknown and preserves it when preparing', () => {
  const future = node(1, { version: 9, props: { futureField: [{ value: 1 }] } });
  const original = document(future);
  const issues = validateDocument(original, catalog);
  assert.equal(issues[0]?.code, 'unknown_block');
  assert.deepEqual(validateDocument(structuredClone(original), catalog, original), []);
  const prepared = prepareDocument(original, catalog);
  assert.deepEqual(prepared, original);
  assert.notEqual(prepared.roots[0].props.futureField, future.props.futureField);
});

test('allows 200 nodes and rejects 201 before running migrations', () => {
  const roots = Array.from({ length: 200 }, (_, index) => node(index + 1));
  assert.deepEqual(validateDocument(document(...roots), catalog), []);
  const brokenMigrationCatalog: Catalog = new Map(catalog).set('demo/note', {
    ...catalog.get('demo/note')!,
    migrations: { 1: () => { throw new Error('must not run'); } },
  });
  const oversized = document(node(201, { version: 1 }), ...roots);
  assert.equal(validateDocument(oversized, brokenMigrationCatalog)[0]?.code, 'too_many_nodes');
  assert.throws(() => prepareDocument(oversized, brokenMigrationCatalog), { name: 'BuilderDocumentError' });
});

test('accepts a leaf at level 8 and rejects level 9', () => {
  let root = node(1);
  for (let index = 2; index <= 8; index++) {
    root = node(index, { type: 'demo/group', version: 1, props: {}, children: [root] });
  }
  assert.deepEqual(validateDocument(document(root), catalog), []);
  const ninthLevel = node(9, { type: 'demo/group', version: 1, props: {}, children: [root] });
  assert.equal(validateDocument(document(ninthLevel), catalog)[0]?.code, 'too_deep');
});

test('enforces the 512 KiB limit in UTF-8 bytes including JSON escapes', () => {
  const withBody = (body: string) => document(node(1, { type: 'demo/payload', version: 1, props: { body } }));
  const overhead = Buffer.byteLength(JSON.stringify(withBody('')));
  const multibyte = '🪵'.repeat(Math.floor((512 * 1024 - overhead) / 4) - 1);
  const padding = 512 * 1024 - overhead - Buffer.byteLength(multibyte) - 2;
  const body = multibyte + 'a'.repeat(padding) + '\n';
  assert.deepEqual(validateDocument(withBody(body), catalog), []);
  assert.equal(validateDocument(withBody(body + 'a'), catalog)[0]?.code, 'document_too_large');
});

test('requires strict document and node keys, qualified types and positive integral versions', () => {
  const leaf = node(1);
  const cases: [unknown, string][] = [
    [{ ...document(leaf), data: [] }, 'invalid_document'],
    [{ ...document(leaf), schemaVersion: 2 }, 'unsupported_schema_version'],
    [document({ ...leaf, html: '<b>example</b>' } as BuilderNode), 'invalid_node'],
    [document(node(1, { type: 'note' })), 'invalid_type'],
    [document(node(1, { type: 'demo/note\n' })), 'invalid_type'],
    [document(node(1, { version: 0 })), 'invalid_version'],
    [document(node(1, { version: Number.MAX_SAFE_INTEGER + 1 })), 'invalid_version'],
    [document(node(1, { props: [] as never })), 'invalid_props'],
    [document(node(1, { children: {} as never })), 'invalid_children'],
  ];
  for (const [input, code] of cases) assert.equal(validateDocument(input, catalog)[0]?.code, code);
});

test('rejects invalid and duplicate UUIDs across levels', () => {
  assert.equal(validateDocument(document(node(1, { id: 'foreign-id' })), catalog)[0]?.code, 'invalid_id');
  const child = node(10);
  const group = node(2, { type: 'demo/group', version: 1, props: {}, children: [child] });
  const duplicate = { ...child, id: child.id.toUpperCase() };
  assert.deepEqual(validateDocument(document(duplicate, group), catalog), [
    { nodeId: child.id, code: 'duplicate_id', path: 'roots.1.children.0.id' },
  ]);
});

test('rejects children on a registered leaf', () => {
  const leaf = node(1, { children: [node(2)] });
  assert.deepEqual(validateDocument(document(leaf), catalog), [
    { nodeId: leaf.id, code: 'unexpected_children', path: 'roots.0.children' },
  ]);
});

test('checks registered props and reports the affected node and field', () => {
  const broken = node(1, { type: 'demo/link', version: 1, props: { href: 'javascript:alert(1)' } });
  const extra = node(2, { props: { body: 'Note', component: '../Other.svelte' } });
  assert.deepEqual(validateDocument(document(broken, extra), catalog), [
    { nodeId: broken.id, code: 'invalid_props', path: 'roots.0.props.href' },
    { nodeId: extra.id, code: 'invalid_props', path: 'roots.1.props' },
  ]);
});

test('rejects cyclic and non-JSON values before schema validation', () => {
  const props: Record<string, unknown> = {};
  props.self = props;
  for (const invalid of [props, { body: undefined }, { body: Number.NaN }, { body: new Date() }]) {
    assert.equal(validateDocument(document(node(1, { props: invalid })), catalog)[0]?.code, 'invalid_json');
  }
  const prototypeKey = JSON.parse('{"body":"Note","__proto__":{"unsafe":true}}');
  assert.equal(validateDocument(document(node(1, { props: prototypeKey })), catalog)[0]?.code, 'invalid_json');
});

test('rejects Unicode strings PostgreSQL cannot store in JSONB', () => {
  for (const badString of ['\u0000', '\uD800', '\uDFFF']) {
    const badValue = document(node(1, { props: { body: `Note ${badString}` } }));
    assert.equal(validateDocument(badValue, catalog)[0]?.code, 'invalid_json');
    const badKey = document(node(1, { props: { [badString]: 'Note' } }));
    assert.equal(validateDocument(badKey, catalog)[0]?.code, 'invalid_json');
  }
});

test('preserves deep JSON inside an unavailable block without recursive comparison', () => {
  const wrapped = '['.repeat(21_000) + '1' + ']'.repeat(21_000);
  const original = document(node(1, { type: 'disabled/note', props: { wrapped: JSON.parse(wrapped) } }));
  const prepared = prepareDocument(original, catalog);
  assert.deepEqual(validateDocument(prepared, catalog, original), []);
});

test('validates and prepares migrated props without changing the saved document', () => {
  const older = node(1, { version: 1, props: { text: 'save' } });
  const original = document(older);
  assert.deepEqual(validateDocument(original, catalog), []);
  const upgraded = prepareDocument(original, catalog);
  assert.deepEqual(upgraded, document(node(1, { props: { body: 'SAVE' } })));
  assert.deepEqual(prepareDocument(upgraded, catalog), upgraded);
  assert.deepEqual(original, document(node(1, { version: 1, props: { text: 'save' } })));
});

test('returns normalized registered props', () => {
  const original = document(node(1, { props: { body: '  A note  ' } }));
  assert.deepEqual(prepareDocument(original, catalog), document(node(1, { props: { body: 'A note' } })));
});

test('fails preparation for an unsupported document version', () => {
  const future = { ...document(node(1)), schemaVersion: 2 } as unknown as BuilderDocument;
  assert.throws(() => prepareDocument(future, catalog), {
    name: 'BuilderDocumentError',
    issues: [{ code: 'unsupported_schema_version', path: 'schemaVersion' }],
  });
});

test('fails preparation atomically when a migration throws', () => {
  const older = node(1, { version: 1, props: { nested: { text: 'save' } } });
  const original = document(older);
  const snapshot = structuredClone(original);
  const broken: Catalog = new Map(catalog).set('demo/note', {
    ...catalog.get('demo/note')!,
    migrations: {
      1: (props) => {
        (props.nested as { text: string }).text = 'changed';
        throw new Error('failure');
      },
    },
  });
  assert.deepEqual(validateDocument(original, broken), [
    { nodeId: older.id, code: 'migration_failed', path: 'roots.0' },
  ]);
  assert.throws(() => prepareDocument(original, broken), { name: 'BlockMigrationError' });
  assert.deepEqual(original, snapshot);
});

test('rejects a migration result that does not match the current schema', () => {
  const older = node(1, { version: 1, props: { text: 'save' } });
  const broken: Catalog = new Map(catalog).set('demo/note', {
    ...catalog.get('demo/note')!,
    migrations: { 1: () => ({ privateData: 'must not be persisted' }) },
  });
  assert.throws(() => prepareDocument(document(older), broken), { name: 'BuilderDocumentError' });
});
