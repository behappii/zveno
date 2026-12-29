import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import type { ReleasePackage } from '@zveno/extension-kit';
import { createReleaseRegistry, readReleaseDirectory, retireReleaseFiles, stageReleasePackage } from '@zveno/extension-runtime';
import { testDatabase } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

async function installation(t: TestContext) {
  const data = await mkdtemp(join(tmpdir(), 'zveno-retire-'));
  t.after(() => rm(data, { force: true, recursive: true }));
  const root = join(data, 'extensions');
  const db = await testDatabase(t);
  const registry = createReleaseRegistry(db, root);
  const { build, trust } = testPublisher();
  async function prepare(name = 'notes', version = '1.0.0-RC') {
    const staged = await stageReleasePackage(root, build({ name, version }), trust);
    return { ...staged, source: 'offline', enabled: false, grants: [] };
  }
  const accept = (expectedGeneration: string | null, packages: ReleasePackage[]) =>
    registry.acceptRelease(packages, { expectedGeneration, actorId: 'operator' });
  const retire = (generation: string, key = 'module/notes') => retireReleaseFiles(db, root, generation, key);
  return { data, root, db, registry, prepare, accept, retire, trust };
}

test('only the removed disabled version leaves the volume, exactly once, with history intact', postgresOnly, async t => {
  const { data, root, registry, prepare, accept, retire } = await installation(t);
  const old = await prepare('notes', '0.9.0');
  const target = await prepare();
  const other = { ...await prepare('search'), enabled: true };
  const first = await accept(null, [old, other]);
  const previous = await accept(first, [target, other]);
  const current = await accept(previous, [other]);
  const before = await registry.readPreviousRelease(current);
  assert.deepEqual((await Promise.all([retire(current), retire(current)])).sort(), [false, true]);
  await assert.rejects(readdir(dirname(target.directory)), /ENOENT/);
  assert.deepEqual(await readdir(join(data, 'staging')), []);
  for (const pkg of [old, other]) assert.equal(await readReleaseDirectory(root, pkg), pkg.directory);
  assert.deepEqual(await registry.readPreviousRelease(current), before);
  assert.equal((await registry.readActiveRelease()).generation, current);
});

test('retirement requires an exact single removal from the immediate predecessor', postgresOnly, async t => {
  const { root, db, prepare, accept, retire } = await installation(t);
  const target = await prepare();
  const other = await prepare('search');
  const enabled = await accept(null, [{ ...target, enabled: true }]);
  await assert.rejects(retire(enabled));
  const skippedDisable = await accept(enabled, []);
  await assert.rejects(retire(skippedDisable));
  const disabled = await accept(skippedDisable, [target, other]);
  await assert.rejects(retire(disabled));
  const mixed = await accept(disabled, [{ ...other, enabled: true }]);
  await assert.rejects(retire(mixed));
  const restored = await accept(mixed, [target]);
  const ready = await accept(restored, [target]);
  await assert.rejects(retire(ready));
  const current = await accept(ready, []);
  await assert.rejects(retire(ready), /generation/i);
  for (const key of ['module/Notes', '../module/notes', 'module/unknown', 'module/notes/..']) {
    await assert.rejects(retire(current, key));
  }
  await db.execute(sql`UPDATE extension_versions SET manifest = jsonb_set(manifest, '{version}', '"../../notes"')
    WHERE package_key = 'module/notes'`);
  await assert.rejects(retire(current));
  assert.equal(await readReleaseDirectory(root, target), target.directory);
});

test('retirement rejects aliases, linked paths and damaged packages without touching them', postgresOnly, async t => {
  const { data, root, prepare, accept, retire } = await installation(t);
  const target = await prepare();
  const current = await accept(await accept(null, [target]), []);
  const version = dirname(target.directory);
  const saved = join(data, 'saved');
  const alias = join(dirname(version), target.manifest.version.toLowerCase());
  await rename(version, alias);
  await assert.rejects(retire(current));
  await rename(alias, version);
  for (const path of [root, dirname(version), version, join(data, 'staging')]) {
    await rename(path, saved);
    await symlink(saved, path);
    await assert.rejects(retire(current));
    await rm(path);
    await rename(saved, path);
  }
  const file = join(target.directory, 'server/index.js');
  await rename(file, saved);
  await assert.rejects(retire(current));
  await rename(saved, file);
  const bytes = await readFile(file);
  bytes[0] ^= 1;
  await chmod(file, 0o644);
  await writeFile(file, bytes);
  await chmod(file, 0o444);
  await assert.rejects(retire(current), /SHA-256/);
  assert.deepEqual(await readFile(file), bytes);
});

test('retirement waiting on reactivation observes its commit and keeps the live files', postgresOnly, async t => {
  const { root, registry, prepare, accept, retire } = await installation(t);
  const target = await prepare();
  const current = await accept(await accept(null, [target]), []);
  let pending!: Promise<boolean>;
  await registry.acceptRelease([{ ...target, enabled: true }], {
    expectedGeneration: current, actorId: 'operator',
  }, async tx => {
    pending = retire(current);
    pending.catch(() => {});
    const deadline = Date.now() + 5000;
    for (;;) {
      const [blocked] = await tx.execute(sql`
        SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
          AND NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
      `);
      if (blocked) break;
      assert.ok(Date.now() < deadline, 'retirement must wait on the release lock');
      await delay(10);
    }
  });
  await assert.rejects(pending, /generation/i);
  assert.equal(await readReleaseDirectory(root, target), target.directory);
});

test('a disconnected retirement cannot race a new acceptance of the same files', postgresOnly, async t => {
  const { root, db, registry, prepare, accept } = await installation(t);
  const target = await prepare();
  const current = await accept(await accept(null, [target]), []);
  const tag = randomUUID();
  // Keep the actual callback so the test can await it even after postgres.js rejects the outer promise.
  let callback!: Promise<unknown>;
  const worker = Object.create(db) as typeof db;
  worker.transaction = (operation, config) => db.transaction(async tx => {
    await tx.execute(sql`SELECT set_config('application_name', ${tag}, true)`);
    callback = operation(tx);
    // This transaction will be terminated by the test. Do not let the driver
    // attempt an unrelated COMMIT on its already closed socket.
    return new Promise<never>(() => {});
  }, config);

  // Pause one read of the ZIP inside the operator's filesystem work.
  const probe = await open(join(target.directory, 'archive.zip'));
  const prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const stat = prototype.stat;
  let pause!: () => void, resume!: () => void;
  const checking = new Promise<void>(resolve => { pause = resolve; });
  const resumed = new Promise<void>(resolve => { resume = resolve; });
  prototype.stat = async function (...args: unknown[]) {
    prototype.stat = stat;
    pause();
    await resumed;
    return Reflect.apply(stat, this, args);
  };
  try {
    const disconnected = assert.rejects(retireReleaseFiles(worker, root, current, 'module/notes'));
    await Promise.race([checking, disconnected.then(() => assert.fail('retirement failed before verification'))]);
    const [session] = await db.execute(sql`
      SELECT pg_terminate_backend(pid) AS stopped FROM pg_stat_activity
      WHERE application_name = ${tag} AND datname = current_database() AND usename = current_user
        AND state = 'idle in transaction' AND pid <> pg_backend_pid()
    `);
    assert.equal(session?.stopped, true);
    await disconnected;
    await assert.rejects(accept(current, [{ ...target, enabled: true }]), /retir/i);
  } finally {
    prototype.stat = stat;
    resume();
    await callback;
  }
  assert.equal((await registry.readActiveRelease()).generation, current);
  assert.deepEqual(await readdir(dirname(dirname(target.directory))), []);
});

test('a stale or unsafe retirement marker blocks only its package on the affected volume', postgresOnly, async t => {
  const { data, db, trust, prepare, accept, retire } = await installation(t);
  const target = await prepare();
  const current = await accept(await accept(null, [target]), []);
  const marker = join(dirname(dirname(target.directory)), '.retiring');
  await symlink(data, marker);
  await assert.rejects(accept(current, [target]), /retir/i);
  await assert.rejects(retire(current));
  assert.ok((await lstat(marker)).isSymbolicLink());
  await rm(marker);
  await mkdir(marker);
  await assert.rejects(accept(current, [target]), /retir/i);
  await assert.rejects(retire(current));
  assert.deepEqual(await readdir(marker), []);
  const second = join(data, 'second');
  await stageReleasePackage(second, await readFile(join(target.directory, 'archive.zip')), trust);
  await createReleaseRegistry(db, second).acceptRelease([target], { expectedGeneration: current, actorId: 'operator' });
  await rmdir(marker);
});

test('retirement preserves a distinct version differing only by SemVer suffix case', postgresOnly, async t => {
  const { root, prepare, accept, retire } = await installation(t);
  const target = await prepare();
  const sibling = '1.0.0-rc';
  const alias = join(dirname(dirname(target.directory)), sibling);
  const exists = await lstat(alias).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (exists) {
    // On a case-insensitive volume a second spelling cannot stage a distinct artifact.
    await assert.rejects(prepare('notes', sibling));
    assert.equal(await readReleaseDirectory(root, target), target.directory);
    return;
  }
  const other = await prepare('notes', sibling);
  const current = await accept(await accept(null, [target]), []);
  assert.equal(await retire(current), true);
  assert.equal(await readReleaseDirectory(root, other), other.directory);
});
