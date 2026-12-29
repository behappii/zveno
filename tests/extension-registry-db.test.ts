import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import type { ReleasePackage } from '@zveno/extension-kit';
import { compareModules, createReleaseRegistry, stageReleasePackage } from '@zveno/extension-runtime';
import { testSchema } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

async function installation(t: TestContext, other = false) {
  const path = await mkdtemp(join(tmpdir(), 'zveno-registry-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const db = await testSchema(t, 'zveno_test', other ? 'TEST_DATABASE_URL_SECOND' : 'TEST_DATABASE_URL');
  await runMigrations(coreMigrations, db.url);
  const registry = createReleaseRegistry(db.connect(), join(path, 'extensions'));
  async function prepare(version: string, publisher = 'example', name = 'notes'): Promise<ReleasePackage> {
    const { build, trust } = testPublisher(publisher);
    const archive = build({ name, version, capabilities: ['notes.read'] });
    const { manifest, sha256 } = await stageReleasePackage(join(path, 'extensions'), archive, trust);
    return { manifest, sha256, source: 'offline', enabled: true, grants: ['notes.read'] };
  }
  return { ...db, path, registry, prepare };
}

test('reads an offline release once without importing its code and compares with static modules', postgresOnly, async t => {
  const { registry, prepare } = await installation(t);
  const other = await installation(t, true);
  assert.deepEqual(await registry.readActiveRelease(), { generation: null, packages: [] });
  const a = await prepare('1.0.0');
  const disabled = { ...await prepare('2.0.0', 'example', 'search'), enabled: false, grants: [] };
  const id = await registry.acceptRelease([a, disabled], { actorId: 'operator', expectedGeneration: null });
  const snapshot = await registry.readActiveRelease();
  assert.equal(snapshot.generation, id);
  assert.deepEqual(snapshot.packages, [a, disabled]);
  assert.ok(Object.isFrozen(snapshot.packages[0].manifest));
  assert.deepEqual(compareModules(snapshot, [{ name: 'notes', version: '1.0.0' }]), []);
  assert.deepEqual(compareModules(snapshot, [{ name: 'search', version: '2.0.0' }]), [
    { name: 'notes', configured: null, installed: '1.0.0' },
    { name: 'search', configured: '2.0.0', installed: null },
  ]);
  assert.deepEqual(await other.registry.readActiveRelease(), { generation: null, packages: [] });
  const b = await prepare('1.0.1');
  const next = await registry.acceptRelease([b], { actorId: 'operator', expectedGeneration: id });
  assert.notEqual(next, id);
  assert.deepEqual(await registry.readRelease(id), snapshot);
  assert.deepEqual((await registry.readActiveRelease()).packages, [b]);
  assert.deepEqual(snapshot.packages, [a, disabled]);
});

test('rejects tampering, partial releases and an unapproved publisher even after removal', postgresOnly, async t => {
  const { registry, prepare, client } = await installation(t);
  const a = await prepare('1.0.0');
  const initial = await registry.acceptRelease([a], { actorId: 'operator', expectedGeneration: null });
  const accept = (packages: ReleasePackage[]) => registry.acceptRelease(packages, { actorId: 'operator', expectedGeneration: initial });
  await assert.rejects(accept([{ ...a, sha256: 'a'.repeat(64) }]));
  await assert.rejects(accept([{ ...a, source: 'https://user:pass@invalid.test' }]));
  await assert.rejects(accept([{ ...a, grants: ['everything'] }]));
  await assert.rejects(accept([a, a]));
  const b = await prepare('1.0.1', 'changed');
  await assert.rejects(accept([b]), /publisher/i);
  assert.equal((await registry.readActiveRelease()).generation, initial);
  const empty = await accept([]);
  const options = { actorId: 'operator', expectedGeneration: empty };
  await assert.rejects(registry.acceptRelease([b], options), /publisher/i);
  const approved = { 'module/notes': { from: 'example', to: 'changed' } };
  await registry.acceptRelease([b], { ...options, publisherChanges: approved });
  assert.deepEqual((await registry.readActiveRelease()).packages, [b]);
  const rows = await client`SELECT stage, actor_id, plan_digest, result FROM extension_operations`;
  assert.equal(rows.length, 3);
  assert.ok(rows.every(row => row.stage === 'accepted' && row.actor_id === 'operator' && /^[a-f0-9]{64}$/.test(row.plan_digest)));
  assert.ok(rows.some(row => row.result.publisherChanges?.['module/notes']?.to === 'changed'));
});

test('registry serializes changes, rolls back a failed write and rejects stale expectations', postgresOnly, async t => {
  const { registry, prepare, client } = await installation(t);
  const a = await prepare('1.0.0');
  const options = { actorId: 'operator', expectedGeneration: null };
  const race = await Promise.allSettled([registry.acceptRelease([a], options), registry.acceptRelease([], options)]);
  assert.equal(race.filter(row => row.status === 'fulfilled').length, 1);
  const previous = await registry.readActiveRelease();
  assert.ok(previous.generation);
  await assert.rejects(registry.acceptRelease([a], options), /generation/i);
  await client`ALTER TABLE extension_operations ADD CONSTRAINT fail_write CHECK (false) NOT VALID`;
  const b = await prepare('1.0.1');
  await assert.rejects(registry.acceptRelease([b], { ...options, expectedGeneration: previous.generation }));
  assert.deepEqual(await registry.readActiveRelease(), previous);
  assert.equal((await client`SELECT id FROM extension_generations`).length, 1);
  assert.equal((await client`SELECT version FROM extension_versions WHERE version='1.0.1'`).length, 0);
});

test('a different archive cannot replace a recorded version even on a new volume', postgresOnly, async t => {
  const { registry, prepare, connect, path } = await installation(t);
  const a = await prepare('1.0.0');
  const generation = await registry.acceptRelease([a], { actorId: 'operator', expectedGeneration: null });
  const { build, trust } = testPublisher();
  const root = join(path, 'new');
  const changed = await stageReleasePackage(root, build({ name: 'notes', version: '1.0.0' }), trust);
  const replacement = createReleaseRegistry(connect(), root);
  await assert.rejects(replacement.acceptRelease([{ ...changed, source: 'offline', enabled: true, grants: [] }],
    { actorId: 'operator', expectedGeneration: generation }), /different artifact/);
  assert.deepEqual((await registry.readActiveRelease()).packages, [a]);
});

test('the comparison CLI reports pinned instead of available versions without changing the site', postgresOnly, async t => {
  const { registry, prepare, url, client } = await installation(t);
  const a = await prepare('1.0.0');
  const generation = await registry.acceptRelease([a], { actorId: 'operator', expectedGeneration: null });
  await prepare('1.1.0');
  const run = spawnSync(process.execPath, ['--no-env-file', 'scripts/cms.mjs', 'extension', 'compare'], {
    env: { PATH: process.env.PATH, DATABASE_URL: url }, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.generation, generation);
  assert.equal(report.differences.find((row: { name: string }) => row.name === 'notes').installed, '1.0.0');
  assert.equal((await client`SELECT id FROM extension_operations`).length, 1);
});
