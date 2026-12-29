import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, cp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { runMigrations } from '@zveno/db/migrate';
import { siteMigrationPlan } from '../scripts/migrate.ts';
import { createReleaseRegistry, loadRelease } from '@zveno/extension-runtime';
import { createApp, kernelPermissions } from '@zveno/kernel';
import { loadReleaseTheme } from '@zveno/kernel/themes/release';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
import { planReleaseChange, applyReleaseChange, type ReleaseChange } from '../scripts/lib/extension-lifecycle.ts';
import { adoptSite, inspectSource, previewAdoption } from '../scripts/adopt-site.ts';
import { testSchema } from './helpers/database.ts';
import { buildFixture } from './helpers/extension-build.ts';
import { testCatalog } from './helpers/extension-catalog.ts';
import { createLegacySite, legacySite } from './helpers/legacy-site.ts';

const postgresOnly = { skip: process.env.TEST_EXTENSION_DB !== '1' };

test('N1 site adoption is read-only until confirmed, binds source and SQL, preserves data on two runs', postgresOnly, async t => {
  const { url, connect, client } = await testSchema(t);
  const publisher = await buildFixture(t);
  const db = connect();
  const legacy = join(await realpath(publisher.temp), 'legacy');
  const root = join(await realpath(publisher.temp), 'adopted');
  const source = { db, site: legacySite, themes: join(legacy, 'themes'), project: resolve('.') };
  const registry = createReleaseRegistry(db, root);
  const content = await createLegacySite({ db, root: legacy, url });
  await client`UPDATE settings SET value = value || '{"$pinned":["logo"]}'::jsonb WHERE key = 'theme.settings.default'`;
  async function snapshot() {
    const rows = [];
    for (const table of ['users', 'sessions', 'settings', 'themes', 'media', 'entries', 'revisions', 'form_submissions',
      '_zveno_migrations']) {
      rows.push(await client`SELECT to_jsonb(t) AS row FROM ${client(table)} AS t ORDER BY 1`);
    }
    return rows;
  }
  const legacyRows = await snapshot();
  const inventory = await inspectSource(source);
  assert.equal(inventory.activeTheme, 'plain');
  assert.equal(inventory.pinnedBuiltin, false);
  assert.ok(inventory.sourceHash && inventory.siteId && content.svgUrl);
  const builtin = join(legacy, 'themes/default', (await readdir(join(legacy, 'themes/default')))[0]);
  const pinned = await inspectSource({ ...source, pinnedDir: builtin });
  assert.equal(pinned.activeTheme, 'default');
  assert.notEqual(pinned.sourceHash, inventory.sourceHash);
  assert.doesNotMatch(JSON.stringify(inventory), /Fixture Visitor|password|visitor@example|token|<svg/i);
  // This separately approved compatible release keeps the source contact profile.
  const path = join(publisher.temp, 'cms-for-contact');
  await cp('modules/cms', path, { recursive: true,
    filter: file => !['node_modules', 'dist', '.env'].includes(basename(file)) });
  for (const legal of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(legal, join(path, legal));
  await writeFile(join(path, 'src/extension.ts'), `import { createCmsModule } from './index.ts';
    export default createCmsModule({contact:{enabled:true,consent:{
      ru:{text:'Тестовое согласие',privacyUrl:'/blog/legacy-release'},
      en:{text:'Fixture consent',privacyUrl:'/en/blog/legacy-release'}
    }}});`);
  const cms = await publisher.publish(path);
  const plain = await publisher.publish('packages/theme-plain');
  const original = await publisher.publish('packages/theme-default');
  const releases = [cms, plain, original];
  const { dir } = await testCatalog(publisher, releases);
  const approval = (sourceHash: string) => writeFile(join(dir, 'adoption.json'), JSON.stringify({
    formatVersion: 1, sources: [{ sourceHash, packages: releases.map(r => r.sha256) }],
  }));
  await approval(pinned.sourceHash);
  const pinnedSource = { ...source, pinnedDir: builtin };
  await assert.rejects(previewAdoption(pinnedSource, dir), /Run source migrations/);
  assert.deepEqual(await snapshot(), legacyRows);
  const sourcePlan = siteMigrationPlan(legacySite);
  await runMigrations(sourcePlan.migrations, url, { backfills: sourcePlan.backfills });
  const before = await snapshot();
  const pinnedPlan = await previewAdoption(pinnedSource, dir);
  assert.deepEqual(pinnedPlan.packages.filter(p => p.enabled).map(p => p.key).sort(), ['module/cms', 'theme/default']);
  const custom = join(legacy, 'pinned');
  await cp(builtin, custom, { recursive: true });
  const descriptor = JSON.parse(await readFile(join(custom, 'theme.json'), 'utf8'));
  delete descriptor.settings.logo;
  await writeFile(join(custom, 'theme.json'), JSON.stringify(descriptor));
  const localPin = { ...source, pinnedDir: custom };
  await approval((await inspectSource(localPin)).sourceHash);
  await assert.rejects(previewAdoption(localPin, dir), /theme.*(contract|settings)/i);
  await assert.rejects(previewAdoption(source, dir), /unrecognized source/i);
  await approval(inventory.sourceHash);
  const plan = await previewAdoption(source, dir);
  assert.deepEqual(plan.serviceTasks, [
    { key: 'module/cms', id: 'cms-localized-settings', version: 1 },
    { key: 'module/cms', id: 'cms-search-index', version: 1 },
  ]);
  assert.deepEqual(plan.packages.filter(p => p.enabled).map(p => p.key).sort(), ['module/cms', 'theme/plain']);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await registry.readActiveRelease()).generation, null);
  const noFiles = () => assert.rejects(readdir(root), { code: 'ENOENT' });
  await noFiles();
  const changed = join(legacy, 'themes/plain', plain.manifest.version, 'server/index.js');
  const js = await readFile(changed);
  await writeFile(changed, 'throw Error("do not import an unverified theme")');
  await assert.rejects(previewAdoption(source, dir), /unrecognized source/i);
  await writeFile(changed, js);
  const localSql = join(legacy, 'local.sql');
  const { modules: [existing] } = legacySite;
  const migrations = [...existing.migrations!];
  await writeFile(localSql, (await readFile(migrations[0].path, 'utf8')) + '\n-- local modification');
  migrations[0] = { ...migrations[0], path: localSql };
  const changedSource = { ...source, site: { ...legacySite, modules: [{ ...existing, migrations }] } };
  await approval((await inspectSource(changedSource)).sourceHash);
  await assert.rejects(previewAdoption(changedSource, dir), /SQL/);
  await approval(inventory.sourceHash);
  let backups = 0;
  const backup = async () => { backups++; return 'd'.repeat(64); };
  const options = { root, dir, confirm: plan.digest, backup };
  await assert.rejects(adoptSite(source, { ...options, confirm: 'f'.repeat(64) }), /confirmation/i);
  await assert.rejects(adoptSite(source, { ...options, backup: async () => { throw new Error('backup failed'); } }), /backup failed/);
  assert.equal(backups, 0);
  await noFiles();
  assert.deepEqual(await snapshot(), before);
  const first = await adoptSite(source, options);
  assert.ok(first.generation);
  assert.equal((await adoptSite(source, options)).generation, first.generation);
  assert.equal(backups, 1);
  assert.equal((await client`SELECT 1 FROM extension_generations`).length, 1);
  assert.equal((await client`SELECT 1 FROM extension_migrations`).length, migrations.length);
  assert.deepEqual((await client`SELECT task_id FROM extension_task_owners
    WHERE package_key = 'module/cms' ORDER BY task_id`).map(row => row.task_id),
  ['cms-localized-settings', 'cms-search-index']);
  assert.deepEqual(await snapshot(), before);
  const active = await registry.readActiveRelease();
  const loaded = await loadRelease({ ...legacySite, modules: [] }, active, root, kernelPermissions.map(p => p.name));
  assert.deepEqual(loaded.site.modules.map(m => m.name), ['cms']);
  assert.ok(loaded.themeDir?.includes('/plain/'));
  const { app } = await createApp(loaded.site, {
    runtime: loaded.runtime, database: { db, close: async () => {} }, storage: new DiskStorage(join(legacy, 'uploads')),
    themes: {
      root: source.themes,
      fixed: await loadReleaseTheme(loaded.themeDir!, loaded.site.modules, loaded.ssr, loaded.assetBases, loaded.site),
    },
    env: { publicOrigin: 'http://example.test', production: false, trustProxy: false, requestTokenSecret: 'a'.repeat(64) },
    adminDir: null, islandsDir: join(legacy, 'islands'), logger: false,
  });
  try {
    const ru = await app.inject('/blog/legacy-release');
    assert.equal(ru.statusCode, 200);
    assert.ok(ru.body.includes('Контрольная публикация') && ru.body.includes(content.svgUrl));
    assert.equal((await app.inject(content.svgUrl)).statusCode, 200);
    const en = await app.inject('/en/blog/legacy-release');
    assert.equal(en.statusCode, 200);
    assert.ok(en.body.includes('Legacy publication'));
    const moved = await app.inject('/blog/legacy-release-v0');
    assert.equal(moved.statusCode, 301);
    assert.equal(moved.headers.location, '/blog/legacy-release');
    const form = await app.inject('/contact');
    assert.equal(form.statusCode, 200);
    assert.ok(form.body.includes('Тестовое согласие'));
  } finally { await app.close(); }
  assert.equal((await client`SELECT owner_id FROM extension_site`)[0].owner_id, null);
  const cli = spawnSync(process.execPath, ['--no-env-file', '--no-install', 'scripts/cms.mjs', 'extension', 'adopt', '--inspect'], {
    env: { PATH: process.env.PATH, DATABASE_URL: url, THEMES_DIR: source.themes }, encoding: 'utf8',
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).generation, first.generation);

  const site = { ...legacySite, modules: [] };
  const ctx = { db, site, dir, root };
  const key = 'module/cms';
  const disable = { action: 'disable', key } as const;
  const enable = { action: 'enable', key } as const;
  const remove = { action: 'remove', key } as const;
  const purge = { action: 'purge', key } as const;
  const install = { action: 'install', key, sha256: cms.sha256 } as const;
  const planChange = (request: ReleaseChange) => planReleaseChange(ctx, request);
  const change = async (request: ReleaseChange) =>
    applyReleaseChange(ctx, request, { confirm: (await planChange(request)).digest, backup });
  const retained = async () => (await client`SELECT media_id FROM extension_retained_media`).map(r => r.media_id);
  const reload = async () => loadRelease(site, await registry.readActiveRelease(), root, kernelPermissions.map(p => p.name));
  await assert.rejects(planChange(disable), /owner/i);
  const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
  const [{ id: ownerId }] = await client`SELECT id FROM users WHERE role='admin'`;
  const owner = await assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'test' });
  await assert.rejects(planChange(remove), /disable/i);
  await assert.rejects(planChange(purge), /enabled/i);
  const stale = await planChange(disable);
  await assert.rejects(applyReleaseChange(ctx, disable, { confirm: stale.digest, backup: async () => {
    await assignSiteOwner(db, { siteId, expectedEpoch: owner.epoch, ownerId, actorId: 'reauthorize' });
    return backup();
  } }), /owner|confirmation/i);
  assert.equal((await registry.readActiveRelease()).generation, first.generation);
  await client`UPDATE extension_media_policies SET policy = jsonb_set(policy, '{sources}', '[]')
    WHERE package_key = ${key}`;
  await assert.rejects(change(disable), /incomplete|policy|coverage/i);
  assert.deepEqual(await retained(), []);
  assert.equal((await registry.readActiveRelease()).generation, first.generation);
  const policy = await readFile('modules/cms/media-policy.json', 'utf8');
  await client`UPDATE extension_media_policies SET policy = ${client.json(JSON.parse(policy))} WHERE package_key = ${key}`;
  const reference = await snapshot();
  await change(disable);
  assert.deepEqual((await reload()).site.modules, []);
  assert.deepEqual(await retained(), [content.imageId]);
  await assert.rejects(client`UPDATE media SET deleting=true WHERE id=${content.imageId}`, { code: '23503' });
  await change(remove);
  assert.equal((await registry.readActiveRelease()).packages.some(p => p.manifest.name === 'cms'), false);
  await assert.rejects(readdir(join(root, 'module/cms', cms.manifest.version)), { code: 'ENOENT' });
  assert.deepEqual(await retained(), [content.imageId]);
  assert.deepEqual(await snapshot(), reference);
  await change(install);
  assert.equal((await reload()).site.modules.length, 0);
  assert.deepEqual(await retained(), [content.imageId]);
  await change(enable);
  assert.deepEqual((await reload()).site.modules.map(m => m.name), ['cms']);
  assert.deepEqual(await retained(), []);
  assert.deepEqual(await snapshot(), reference);
  await change(disable);
  await change(remove);
  const preview = await planChange(purge);
  assert.equal(preview.purge?.tables.find(table => table.name === 'revisions')?.count, 9);
  await assert.rejects(applyReleaseChange(ctx, purge, { confirm: 'e'.repeat(64), backup }), /confirmation/i);
  await assert.rejects(change(purge), /reservation/i);
  assert.deepEqual(await retained(), [content.imageId]);
  await client`UPDATE form_submission_nonces SET expires_at = now() - interval '1 minute'`;
  await client`UPDATE form_submissions SET created_at = now() - interval '91 days' WHERE id =
    (SELECT min(id) FROM form_submissions)`;
  const cleanup = (mode: string) => {
    const run = spawnSync(process.execPath, ['--no-env-file', '--no-install', 'scripts/cms.mjs', 'extension', 'retention', mode], {
      env: { PATH: process.env.PATH, DATABASE_URL: url }, encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout).find((r: { table: string }) => r.table === 'form_submissions');
  };
  assert.equal(cleanup('--dry-run').matched, 1);
  assert.equal((await client`SELECT id FROM form_submissions`).length, 2);
  assert.equal(cleanup('--apply').deleted, 1);
  assert.equal((await client`SELECT id FROM form_submissions`).length, 1);
  await assert.rejects(applyReleaseChange(ctx, purge, { confirm: preview.digest, backup }), /confirmation/i);
  await change(purge);
  assert.deepEqual(await retained(), []);
  assert.equal((await client`SELECT id FROM entries`).length, 0);
  assert.equal((await client`SELECT id FROM revisions`).length, 0);
  assert.equal((await client`SELECT 1 FROM extension_migrations`).length, migrations.length);
  assert.equal((await client`SELECT 1 FROM extension_operations WHERE stage='purged' AND backup_ref IS NOT NULL`).length, 1);
  assert.equal((await client`SELECT 1 FROM media WHERE id=${content.imageId}`).length, 1);
  assert.deepEqual((await snapshot())[2], reference[2]);
});

test('a change of task ownership invalidates a legacy adoption confirmation even with identical ZIPs', postgresOnly, async t => {
  const { mkdir } = await import('node:fs/promises');
  const { updateFixture } = await import('./helpers/extension-update.ts');
  const f = await updateFixture(t);
  const names = ['notes', 'notes-search'];
  const project = join(f.temp, 'project');
  await mkdir(project);
  for (const filename of ['site.config.ts', 'bun.lock']) await writeFile(join(project, filename), 'source');
  const archives = [];
  for (const name of names) {
    await mkdir(join(project, 'modules', name), { recursive: true });
    await writeFile(join(project, 'modules', name, 'package.json'), '{}');
    const { sha256 } = await f.add({ name, version: '1.0.0' }, { 'server/index.js': 'throw Error()' });
    archives.push(sha256);
  }
  await f.client`INSERT INTO _zveno_migrations (id) VALUES ('notes-search-index-v1')`;
  const source = (owner: string) => ({
    project, db: f.db, themes: join(f.temp, 'themes'),
    site: { ...f.site, modules: names.map(name => ({
      name, version: '1.0.0',
      maintenance: { backfills: owner === name ? [{ id: 'notes-search-index', version: 1, async run() {} }] : [] },
    })) },
  });
  const { sourceHash } = await inspectSource(source('notes'));
  await writeFile(join(f.dir, 'adoption.json'), JSON.stringify({
    formatVersion: 1, sources: [{ sourceHash, packages: archives }],
  }));
  const first = await previewAdoption(source('notes'), f.dir);
  const second = await previewAdoption(source('notes-search'), f.dir);
  assert.deepEqual(first.packages, second.packages);
  assert.equal(first.sourceHash, second.sourceHash);
  assert.notEqual(first.digest, second.digest);
  await assert.rejects(adoptSite(source('notes-search'), {
    root: f.root, dir: f.dir, confirm: first.digest, backup: async () => assert.fail('stale backup'),
  }), /confirmation/);
});
