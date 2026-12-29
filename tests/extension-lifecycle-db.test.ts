import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createUser } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { createReleaseRegistry } from '@zveno/extension-runtime';
import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
import { applyReleaseChange, planReleaseChange, type ReleaseChange } from '../scripts/lib/extension-lifecycle.ts';
import { inspectSource, previewAdoption } from '../scripts/adopt-site.ts';
import { testSchema } from './helpers/database.ts';
import { testPublisher } from './helpers/extension.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

async function fixture(t: test.TestContext) {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-changes-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'extensions');
  const dir = join(temp, 'catalog');
  await mkdir(dir);
  const { build, trust } = testPublisher();
  const publicKey = trust.publishers.get('example')!.publicKey.export({ type: 'spki', format: 'pem' });
  const approvals: { sha256: string; grants: string[] }[] = [];
  const save = async (revoked = false) => writeFile(join(dir, 'catalog.json'), JSON.stringify({
    formatVersion: 1, publishers: [{ name: 'example', publicKey, revoked }], packages: approvals,
  }));
  async function add(name: string, version: string, dependencies = {}, code = 'throw Error("must not import")',
    capabilities: string[] = [], ungrantedAdmin = false) {
    const bytes = build({ name, version, dependencies, capabilities,
      ...(ungrantedAdmin ? {
        requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
        entrypoints: { server: 'server/index.js', admin: 'admin/index.js' },
      } : {}),
    }, { 'server/index.js': code, ...(ungrantedAdmin ? { 'admin/index.js': 'export {};' } : {}) });
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await writeFile(join(dir, sha256 + '.zip'), bytes);
    approvals.push({ sha256, grants: capabilities });
    await save();
    return { key: 'module/' + name, sha256, action: 'install' as const };
  }
  const ownerId = (await createUser(db, { email: 'owner@example.test', role: 'admin', passwordHash: null })).id;
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  await assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'test' });
  const site = { modules: [], locales: ['ru'], defaultLocale: 'ru', name: 'Empty', coreMigrations };
  const ctx = { db, site, dir, root };
  const registry = createReleaseRegistry(db, root);
  await registry.acceptRelease([], { actorId: 'installer', expectedGeneration: null });
  const plan = (request: ReleaseChange) => planReleaseChange(ctx, request);
  const change = async (request: ReleaseChange, backup = async () => '0'.repeat(64)) =>
    applyReleaseChange(ctx, request, { confirm: (await plan(request)).digest, backup });
  return { registry, root, add, save, change, plan, client };
}

test('reinstall cannot occupy a previously registered version using another approved archive', postgresOnly, async t => {
  const { add, root, change, registry } = await fixture(t);
  const original = await add('notes', '1.0.0');
  await change(original);
  const removed = await change({ action: 'remove', key: original.key });
  const replacement = await add('notes', '1.0.0', {}, 'throw Error("replacement")');
  let backups = 0;
  await assert.rejects(change(replacement, async () => { backups++; return '0'.repeat(64); }), /different artifact/i);
  assert.equal(backups, 0);
  assert.equal((await registry.readActiveRelease()).generation, removed);
  assert.deepEqual(await readdir(join(root, 'module/notes')), []);
  await change(original);
  assert.equal((await registry.readActiveRelease()).packages[0].sha256, original.sha256);
});

test('disabled code stays inert, pins and dependent packages survive enable, disable and removal', postgresOnly, async t => {
  const { add, plan, change, registry, save, client } = await fixture(t);
  const notes = await add('notes', '1.0.0');
  const clips = await add('clips', '1.0.0', { 'module/notes': '^1.0.0' });
  const notes2 = await add('notes', '2.0.0');
  const { key } = notes;
  await change(clips);
  await assert.rejects(plan({ action: 'enable', key: clips.key }), /module\/notes/);
  await change(notes);
  const disabled = await registry.readActiveRelease();
  assert.ok(disabled.packages.every(p => !p.enabled && !p.grants.length));
  await assert.rejects(change({ action: 'enable', key }, async () => { await save(true); return '2'.repeat(64); }));
  assert.equal((await registry.readActiveRelease()).generation, disabled.generation);
  await save();
  await change({ action: 'enable', key });
  await change({ action: 'enable', key: clips.key });
  await assert.rejects(plan({ action: 'disable', key }), /module\/clips/);
  await assert.rejects(plan({ ...notes2, action: 'update' }), /module\/clips/);
  await change({ action: 'disable', key: clips.key });
  await change({ action: 'disable', key });
  await assert.rejects(plan({ action: 'remove', key }), /module\/clips/);
  await change({ action: 'remove', key: clips.key });
  await change({ action: 'remove', key });
  assert.equal((await registry.readActiveRelease()).packages.length, 0);
  assert.equal((await client`SELECT * FROM extension_versions`).length, 2);
});

test('a module with public routes still needs a theme when it declares no templates', postgresOnly, async t => {
  const { add, plan, change, registry } = await fixture(t);
  const routes = await add('visitors', '1.0.0', {}, undefined, ['public.routes']);
  const installed = await change(routes);
  await assert.rejects(plan({ action: 'enable', key: routes.key }), /theme/i);
  assert.equal((await registry.readActiveRelease()).generation, installed);
});

test('disabled mandatory dependencies cannot form an unremovable cycle', postgresOnly, async t => {
  const { add, plan, change, registry } = await fixture(t);
  const a = await add('a', '1.0.0', { 'module/b': '^1.0.0' });
  const b = await add('b', '1.0.0', { 'module/a': '^1.0.0' });
  const installed = await change(a);
  await assert.rejects(plan(b), /cycle/i);
  assert.equal((await registry.readActiveRelease()).generation, installed);
  await change({ action: 'remove', key: a.key });
});

test('operator rejects missing entrypoint grants before staging or evaluating a module', postgresOnly, async t => {
  const { add, plan } = await fixture(t);
  const admin = await add('panel', '1.0.0', {}, undefined, [], true);
  await assert.rejects(plan(admin), /grant.*admin/i);
});

test('adoption checks cycles in the complete inventory, including two inactive themes', postgresOnly, async t => {
  const { url, connect, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  const db = connect();
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'zveno-cycle-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const themes = join(temp, 'themes');
  const dir = join(temp, 'catalog');
  await mkdir(dir);
  const { build, trust } = testPublisher();
  const publicKey = trust.publishers.get('example')!.publicKey.export({ type: 'spki', format: 'pem' });
  const packages = [];
  for (const [name, other] of [['sky', 'day'], ['day', 'sky']]) {
    const version = '1.0.0';
    const manifest = { name, version, label: name, description: name, templates: ['page'], blocks: [], settings: {} };
    const source = 'throw Error("must not import")';
    const fields = { name, version, kind: 'theme' as const, capabilities: ['ssr'],
      requires: { core: '^0.1.0', moduleKit: '^0.1.0', ssr: '^0.1.0' }, dependencies: { ['theme/' + other]: version } };
    const zip = build(fields, { 'theme.json': JSON.stringify(manifest), 'server/index.js': source });
    const sha256 = createHash('sha256').update(zip).digest('hex');
    packages.push({ sha256, grants: ['ssr'] });
    await writeFile(join(dir, sha256 + '.zip'), zip);
    const subdir = join(themes, name, version);
    await mkdir(join(subdir, 'server'), { recursive: true });
    await writeFile(join(subdir, 'theme.json'), JSON.stringify(manifest));
    await writeFile(join(subdir, 'server/index.js'), source);
    await client`INSERT INTO themes (name,version,manifest) VALUES (${name}, ${version}, ${client.json(manifest)})`;
  }
  await writeFile(join(dir, 'catalog.json'), JSON.stringify({
    formatVersion: 1, publishers: [{ name: 'example', publicKey }], packages,
  }));
  const site = { modules: [], locales: ['ru'], defaultLocale: 'ru', name: 'Empty', coreMigrations };
  const ctx = { db, site, themes, project: resolve('.') };
  const { sourceHash } = await inspectSource(ctx);
  await writeFile(join(dir, 'adoption.json'), JSON.stringify({
    formatVersion: 1, sources: [{ sourceHash, packages: packages.map(p => p.sha256) }],
  }));
  await assert.rejects(previewAdoption(ctx, dir), /cycle/i);
  assert.equal((await client`SELECT 1 FROM extension_generations`).length, 0);
});
