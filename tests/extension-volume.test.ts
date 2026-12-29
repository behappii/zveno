import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { readReleaseDirectory, stageReleasePackage } from '../packages/extension-runtime/src/volume.ts';
import { testPublisher } from './helpers/extension.ts';

const { build, trust } = testPublisher();
const server = 'server/index.js';
const code = 'throw new Error("module executed")';
const migration = { id: 'notes-0001', path: 'migrations/0001_notes.sql' };
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

const signed = (version = '1.0.0', source = code, path = server) => build({
  name: 'notes', version, migrations: [migration], dependencies: { 'module/z': '^1.0.0', 'module/a': '^2.0.0' },
}, { [path]: source, [migration.path]: 'SELECT 1 / 0;' });

async function volume(t: TestContext) {
  const data = await mkdtemp(join(tmpdir(), 'zveno-volume-'));
  t.after(() => rm(data, { force: true, recursive: true }));
  return { data, root: join(data, 'extensions'), staging: join(data, 'staging') };
}

test('rejects untrusted or unsafe ZIPs before creating anything on the volume', async t => {
  const { root, data } = await volume(t);
  await assert.rejects(stageReleasePackage(root, signed(), { publishers: new Map() }), /издатель/);
  await assert.rejects(stageReleasePackage(root, signed(), { ...trust, expectedSha256: '0'.repeat(64) }), /SHA-256/);
  await assert.rejects(stageReleasePackage(root, signed('1.0.0', code, '../escape'), trust), /путь/);
  assert.deepEqual(await readdir(data), []);
});

test('publishes the verified snapshot and preserves the exact ZIP without executing JS or SQL', async t => {
  const { root, staging } = await volume(t);
  const archive = signed();
  const input = Buffer.from(archive);
  const pending = stageReleasePackage(root, input, trust);
  input.fill(0);
  const pkg = await pending;
  assert.equal(pkg.sha256, sha256(archive));
  assert.equal(pkg.directory, join(root, 'module', 'notes', '1.0.0', pkg.sha256));
  assert.deepEqual(await readFile(join(pkg.directory, 'archive.zip')), archive);
  assert.equal(await readFile(join(pkg.directory, server), 'utf8'), code);
  assert.equal(await readFile(join(pkg.directory, migration.path), 'utf8'), 'SELECT 1 / 0;');
  assert.equal((await lstat(join(pkg.directory, server))).mode & 0o222, 0);
  assert.deepEqual(await readdir(staging), []);
  await rm(staging, { recursive: true });
  const manifest = { ...pkg.manifest, dependencies: { 'module/a': '^2.0.0', 'module/z': '^1.0.0' } };
  assert.equal(await readReleaseDirectory(root, { manifest, sha256: pkg.sha256 }), pkg.directory);
});

test('simultaneous retries reuse one complete release and preserve it across upgrades', async t => {
  const { root, staging } = await volume(t);
  const archive = signed();
  const [first, second] = await Promise.all([stageReleasePackage(root, archive, trust), stageReleasePackage(root, archive, trust)]);
  assert.deepEqual(first, second);
  const entry = join(first.directory, server);
  const before = await lstat(entry);
  await stageReleasePackage(root, archive, trust);
  const next = await stageReleasePackage(root, signed('2.0.0'), trust);
  assert.equal(await readReleaseDirectory(root, first), first.directory);
  assert.equal(await readReleaseDirectory(root, next), next.directory);
  assert.equal((await lstat(entry)).ino, before.ino);
  assert.deepEqual(await readdir(staging), []);
});

test('competing hashes of one version cannot publish side by side or replace each other', async t => {
  const { root, staging } = await volume(t);
  const archives = [signed(), signed('1.0.0', 'export default 2')];
  const results = await Promise.allSettled(archives.map(archive => stageReleasePackage(root, archive, trust)));
  const winners = results.filter(result => result.status === 'fulfilled');
  assert.equal(winners.length, 1);
  const winner = winners[0].value;
  assert.deepEqual(await readdir(dirname(winner.directory)), [winner.sha256]);
  const other = archives.find(archive => sha256(archive) !== winner.sha256)!;
  await assert.rejects(stageReleasePackage(root, other, trust));
  assert.equal(await readReleaseDirectory(root, winner), winner.directory);
  assert.deepEqual(await readdir(staging), []);
});

test('a failed preparation leaves the previous version intact and no partial upgrade visible', async t => {
  const { root, staging } = await volume(t);
  const first = await stageReleasePackage(root, signed(), trust);
  const versions = dirname(dirname(first.directory));
  await rm(staging, { recursive: true });
  await writeFile(staging, 'blocked');
  await assert.rejects(stageReleasePackage(root, signed('2.0.0'), trust));
  assert.deepEqual(await readdir(versions), ['1.0.0']);
  assert.equal(await readReleaseDirectory(root, first), first.directory);
  await rm(staging);
  await mkdir(join(versions, '2.0.0'));
  await assert.rejects(stageReleasePackage(root, signed('2.0.0'), trust));
  assert.deepEqual(await readdir(join(versions, '2.0.0')), []);
});

test('rejects invalid coordinates and a registry manifest inconsistent with the release', async t => {
  const { root } = await volume(t);
  const pkg = await stageReleasePackage(root, signed(), trust);
  await assert.rejects(readReleaseDirectory(root, { ...pkg, sha256: '../1.0.0/' + pkg.sha256 }));
  for (const change of [{ name: '../notes' }, { version: '../1.0.0' }, { publisher: 'other' },
    { capabilities: ['notes.read'] }, { files: [{ ...pkg.manifest.files[0], path: '../escape' }] }]) {
    await assert.rejects(readReleaseDirectory(root, { ...pkg, manifest: { ...pkg.manifest, ...change } }));
  }
});

for (const path of ['archive.zip', 'extension.json', server, migration.path]) {
  test(`neither startup nor a retry trusts or replaces a damaged ${path}`, async t => {
    const { root } = await volume(t);
    const pkg = await stageReleasePackage(root, signed(), trust);
    const file = join(pkg.directory, path);
    const damaged = await readFile(file);
    damaged[0] ^= 1;
    await chmod(file, 0o644);
    await writeFile(file, damaged);
    await chmod(file, 0o444);
    await assert.rejects(readReleaseDirectory(root, pkg));
    await assert.rejects(stageReleasePackage(root, signed(), trust));
    assert.deepEqual(await readFile(file), damaged);
  });
}

test('checks exact membership and rejects linked files and directories even when the bytes match', async t => {
  const { root, data } = await volume(t);
  const pkg = await stageReleasePackage(root, signed(), trust);
  const entry = join(pkg.directory, server);
  const extra = join(pkg.directory, 'server', 'extra.js');
  await writeFile(extra, code);
  await assert.rejects(readReleaseDirectory(root, pkg));
  await rm(extra);
  const copy = join(data, 'copy');
  await rename(entry, copy);
  await assert.rejects(readReleaseDirectory(root, pkg));
  for (const makeLink of [symlink, link]) {
    await makeLink(copy, entry);
    await assert.rejects(readReleaseDirectory(root, pkg));
    await rm(entry);
  }
  await rename(copy, entry);
  await rename(dirname(entry), copy);
  await symlink(copy, dirname(entry));
  await assert.rejects(readReleaseDirectory(root, pkg));
});

test('rejects symlinked volume paths and never stages inside the published tree', async t => {
  const { root, data, staging } = await volume(t);
  const outside = join(data, 'outside');
  await mkdir(outside);
  await assert.rejects(stageReleasePackage(staging, signed(), trust));
  for (const name of ['extensions', 'extensions/module', 'extensions/module/notes', 'staging']) {
    const isolated = await volume(t);
    const path = join(isolated.data, name);
    await mkdir(dirname(path), { recursive: true });
    await symlink(outside, path);
    await assert.rejects(stageReleasePackage(isolated.root, signed(), trust));
    assert.deepEqual(await readdir(outside), []);
  }
  const pkg = await stageReleasePackage(root, signed(), trust);
  const version = dirname(pkg.directory);
  await rename(version, join(outside, 'saved'));
  await symlink(join(outside, 'saved'), version);
  await assert.rejects(readReleaseDirectory(root, pkg));
  await assert.rejects(stageReleasePackage(root, signed(), trust));
  assert.deepEqual(await readdir(staging), []);
});
