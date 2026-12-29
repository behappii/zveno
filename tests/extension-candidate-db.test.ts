import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { sql } from 'drizzle-orm';
import type { ReleasePackage } from '@zveno/extension-kit';
import { createReleaseRegistry, stageReleasePackage, type ReleaseTransaction } from '@zveno/extension-runtime';
import * as registry from '../packages/extension-runtime/src/registry.ts';
import { testDatabase } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

async function fixture(t: TestContext) {
  const data = await mkdtemp(join(tmpdir(), 'zveno-candidate-'));
  t.after(() => rm(data, { force: true, recursive: true }));
  const root = join(data, 'extensions');
  const db = await testDatabase(t);
  const releases = createReleaseRegistry(db, root);
  const { build, trust } = testPublisher();
  async function stage(name: string, version: string, enabled = true): Promise<ReleasePackage> {
    const capabilities = ['notes.read', 'notes.write'];
    const { manifest, sha256 } = await stageReleasePackage(root, build({ name, version, capabilities }), trust);
    return { manifest, sha256, source: 'offline', enabled, grants: enabled ? capabilities : [] };
  }
  const first = await stage('notes', '1.0.0');
  const initial = await releases.acceptRelease([first], { expectedGeneration: null, actorId: 'operator' });
  const next = await stage('notes', '1.0.1');
  const disabled = await stage('search', '1.0.0', false);
  const packages = [next, disabled];
  const prepare = (items = packages) => db.transaction(tx => registry.prepareGeneration(tx, root, initial, items));
  const publish = (target: string, items = packages) =>
    db.transaction(tx => registry.publishGeneration(tx, root, initial, target, items));
  return { db, root, releases, first, initial, next, disabled, packages, prepare, publish };
}

test('preparing a probe leaves the active release, previous release and operations untouched', postgresOnly, async t => {
  const { db, root, releases, initial, packages, prepare, publish } = await fixture(t);
  const original = await releases.readActiveRelease();
  const history = await db.execute(sql`SELECT * FROM extension_operations`);
  const target = await prepare();
  const candidate = await releases.readRelease(target);
  assert.notEqual(target, initial);
  assert.deepEqual(candidate.packages, packages);
  assert.deepEqual(await releases.readActiveRelease(), original);
  assert.equal((await releases.readPreviousRelease(initial)).generation, null);
  assert.deepEqual(await db.execute(sql`SELECT * FROM extension_operations`), history);
  await assert.rejects(db.transaction(async tx => {
    await registry.publishGeneration(tx, root, initial, target, packages);
    assert.deepEqual(await registry.snapshot(tx), candidate);
    assert.deepEqual(await releases.readActiveRelease(), original);
    throw new Error('failed journal write');
  }), /failed journal write/);
  assert.deepEqual(await releases.readActiveRelease(), original);
  assert.equal((await releases.readPreviousRelease(initial)).generation, null);
  await publish(target);
  assert.deepEqual(await releases.readActiveRelease(), candidate);
  assert.deepEqual(await releases.readPreviousRelease(target), original);
  assert.deepEqual(await db.execute(sql`SELECT * FROM extension_operations`), history);
  await assert.rejects(publish(target), /generation changed/i);
  await assert.rejects(prepare(), /generation changed/i);
});

test('publishing binds every package, its order, version, hash, grants, state, source and publisher', postgresOnly, async t => {
  const { db, releases, first, initial, next, disabled, prepare, publish } = await fixture(t);
  const target = await prepare();
  for (const changed of [
    [next], [disabled, next], [first, disabled], [{ ...next, sha256: first.sha256 }, disabled],
    [{ ...next, grants: ['notes.read'] }, disabled], [next, { ...disabled, enabled: true }],
    [next, { ...disabled, source: 'other' }],
  ]) await assert.rejects(publish(target, changed), /composition/i);
  await assert.rejects(publish(randomUUID()), /unknown release/i);
  await assert.rejects(publish(initial, [first]), /generation/i);
  await assert.rejects(publish(initial.toUpperCase(), [first]), /generation/i);
  await db.execute(sql`UPDATE extension_publishers SET publisher = 'other' WHERE package_key = 'module/search'`);
  await assert.rejects(publish(target), /publisher/i);
  await db.execute(sql`DELETE FROM extension_publishers WHERE package_key = 'module/search'`);
  await assert.rejects(publish(target), /publisher/i);
  assert.equal((await releases.readActiveRelease()).generation, initial);
});

test('preparation and publication verify disabled files and retirement barriers', postgresOnly, async t => {
  const { db, root, releases, initial, disabled, prepare, publish } = await fixture(t);
  const target = await prepare();
  const dir = join(root, 'module', 'search');
  const marker = join(dir, '.retiring');
  await mkdir(marker);
  await assert.rejects(prepare(), /retirement/i);
  await assert.rejects(publish(target), /retirement/i);
  await rmdir(marker);
  const file = join(dir, disabled.manifest.version, disabled.sha256, 'server/index.js');
  const bytes = await readFile(file);
  bytes[0] ^= 1;
  await chmod(file, 0o600);
  await writeFile(file, bytes);
  await assert.rejects(prepare(), /SHA-256/);
  await assert.rejects(publish(target), /SHA-256/);
  assert.equal((await releases.readActiveRelease()).generation, initial);
  assert.equal((await db.execute(sql`SELECT id FROM extension_generations`)).length, 2);
});

test('preparation rejects duplicate keys, publisher changes and rolls back with its caller', postgresOnly, async t => {
  const { db, root, initial, next, packages, prepare } = await fixture(t);
  await assert.rejects(prepare([next, next]), /duplicate/i);
  const { build, trust } = testPublisher('other');
  const changed = await stageReleasePackage(root, build({ name: 'notes', version: '2.0.0' }), trust);
  await assert.rejects(prepare([{ ...next, ...changed, grants: [] }]), /publisher/i);
  await assert.rejects(db.transaction(async tx => {
    await registry.prepareGeneration(tx, root, initial, packages);
    throw new Error('failed approval');
  }), /failed approval/);
  assert.equal((await db.execute(sql`SELECT id FROM extension_generations`)).length, 1);
  assert.equal((await db.execute(sql`SELECT version FROM extension_versions`)).length, 1);
  assert.equal((await db.execute(sql`SELECT publisher FROM extension_publishers`)).length, 1);
  await db.execute(sql`DELETE FROM extension_publishers WHERE package_key = 'module/notes'`);
  await assert.rejects(prepare([{ ...next, ...changed, grants: [] }]), /publisher/i);
  assert.equal((await db.execute(sql`SELECT publisher FROM extension_publishers`)).length, 0);
});

test('candidate steps require a READ COMMITTED transaction and serialize competing publications', postgresOnly, async t => {
  const { db, root, releases, initial, packages, prepare, publish } = await fixture(t);
  const target = await prepare();
  const alternate = await prepare([]);
  for (const work of [
    (tx: ReleaseTransaction) => registry.prepareGeneration(tx, root, initial, packages),
    (tx: ReleaseTransaction) => registry.publishGeneration(tx, root, initial, target, packages),
  ]) {
    await assert.rejects(db.transaction<unknown>(work, { isolationLevel: 'repeatable read' }), /READ COMMITTED/);
    await assert.rejects(work(db as unknown as ReleaseTransaction));
  }
  const race = await Promise.allSettled([publish(target), publish(alternate, [])]);
  assert.equal(race.filter(row => row.status === 'fulfilled').length, 1);
  const failure = race.find(row => row.status === 'rejected');
  assert.match(String(failure?.reason), /generation changed/i);
  const active = await releases.readActiveRelease();
  assert.equal(active.generation, race[0].status === 'fulfilled' ? target : alternate);
  assert.equal((await releases.readPreviousRelease(active.generation)).generation, initial);
});
