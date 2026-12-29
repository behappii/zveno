import assert from 'node:assert/strict';
import test from 'node:test';
import { parseExtensionDescriptor, parseExtensionManifest } from '@zveno/extension-kit';

const server = 'server/index.js';
const service = 'service/index.js';
const legacy = {
  formatVersion: 1, kind: 'module', name: 'site-notes', version: '1.0.0', publisher: 'zveno',
  requires: { core: '^0.1.0', moduleKit: '^0.1.0' }, dependencies: {}, optionalDependencies: {},
  capabilities: ['database'], locales: [], entrypoints: { server }, migrations: [],
};
const task = { id: 'site-notes-search', version: 2 };
const source = { ...legacy, entrypoints: { server, service }, backfills: [task] };
const file = (path: string) => ({ path, size: 12, sha256: 'a0'.repeat(32) });

test('a service is a separate, inventoried entry and remains optional for legacy modules', () => {
  const files = [file(server), file(service)];
  assert.deepEqual(parseExtensionDescriptor(source), source);
  assert.deepEqual(parseExtensionManifest({ ...source, files }), { ...source, files });
  const old = { ...legacy, files: [file(server)] };
  assert.deepEqual(parseExtensionManifest(old), old);
  assert.throws(() => parseExtensionManifest({ ...old, files }), /files/);
  for (const invalid of [
    [file(server)], [file(server), { ...file(service), size: 0 }], [...files, file('service/helper.js')],
  ]) assert.throws(() => parseExtensionManifest({ ...source, files: invalid }), /files/);
});

test('only database modules can declare a fixed service entry with a nonempty signed task list', () => {
  for (const patch of [
    { kind: 'plugin' }, { kind: 'theme', requires: { ...legacy.requires, ssr: '^0.1.0' } },
    { capabilities: ['database.read'] }, { entrypoints: { server, service: server } },
    { entrypoints: { server, service: 'service/other.js' } }, { entrypoints: { server } },
    { backfills: undefined }, { backfills: [] }, { backfills: [{ ...task, run: 'sql' }] },
  ]) assert.throws(() => parseExtensionDescriptor({ ...source, ...patch }), JSON.stringify(patch));
  assert.throws(() => parseExtensionDescriptor({ ...legacy, backfills: [] }));
});

test('backfill IDs and versions match the migration journal and cannot occupy a SQL or task ID twice', () => {
  for (const id of ['site-notes', 'site-notes-', 'site-notes--a', 'site-other-a', 'site-notes-A', 'site-notes-b_c']) {
    assert.throws(() => parseExtensionDescriptor({ ...source, backfills: [{ ...task, id }] }), /backfills/);
  }
  for (const version of [0, -1, 0.1, '1', 2 ** 53]) {
    assert.throws(() => parseExtensionDescriptor({ ...source, backfills: [{ ...task, version }] }), /backfills/);
  }
  const latest = { id: 'site-notes-0001-search', version: Number.MAX_SAFE_INTEGER };
  const backfills = [task, latest];
  assert.deepEqual(parseExtensionDescriptor({ ...source, backfills }).backfills, backfills);
  assert.throws(() => parseExtensionDescriptor({ ...source, backfills: [task, { ...task, version: 3 }] }), /backfills/);
  for (const id of [latest.id, latest.id + '-v1', latest.id + '-v' + latest.version]) {
    const migrations = [{ id, path: 'migrations/0001_init.sql' }];
    assert.throws(() => parseExtensionDescriptor({ ...source, backfills, migrations }), /backfills/);
  }
});
