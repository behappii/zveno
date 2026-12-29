import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { postgresOnly, updateFixture } from './helpers/extension-update.ts';

test('planning and SQL approval never import application code or an unapproved service', postgresOnly, async t => {
  const f = await updateFixture(t);
  const appMarker = join(f.temp, 'app-ran');
  const taskMarker = join(f.temp, 'service-ran');
  const key = 'module/notes';
  const installed = await f.add({
    name: 'notes', version: '1.0.0', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    migrations: [{ id: 'notes-0000-notes', path: 'migrations/0000_notes.sql' }],
    backfills: [{ id: 'notes-populate', version: 1 }],
  }, {
    'migrations/0000_notes.sql': 'CREATE TABLE notes_entries (id serial PRIMARY KEY, title text NOT NULL);',
    'server/index.js': `import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(appMarker)}, "unexpected");`,
    'service/index.js': `import {appendFileSync} from "node:fs";
      import {sql} from "drizzle-orm";
      appendFileSync(${JSON.stringify(taskMarker)}, "service");
      if (process.env.POSTGRES_PASSWORD || process.env.DATABASE_URL || process.env.ZVENO_OWNER_PASSWORD
        || process.env.REQUEST_TOKEN_SECRET || process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE) throw Error("unexpected environment");
      export default [{id:"notes-populate", version:1, async run(tx, site) {
        if (site.defaultLocale !== "ru" || site.modules || site.coreMigrations) throw Error("unexpected site input");
        await tx.execute(sql.raw("INSERT INTO notes_entries (title) VALUES ('ready')"));
      }}]`,
  }, { data: { key, tables: ['notes_entries'], retention: [] }, media: { formatVersion: 1, packageKey: key, sources: [] } });
  const generation = await f.change(installed.install);
  const request = { key, action: 'enable' as const };
  const untouched = async () => {
    await assert.rejects(readFile(appMarker), { code: 'ENOENT' });
    await assert.rejects(readFile(taskMarker), { code: 'ENOENT' });
    assert.equal((await f.client`SELECT to_regclass('notes_entries') AS rel`)[0].rel, null);
  };
  await assert.rejects(f.plan(request), /SQL approval/);
  installed.approval.sql = true;
  await f.save();
  await assert.rejects(f.plan(request), /service approval/);
  await untouched();
  installed.approval.service = true;
  await f.save();
  const plan = await f.plan(request);
  assert.deepEqual(plan.tasks, [{ key, id: 'notes-populate', version: 1 }]);
  assert.equal(plan.pending.length, 1);
  await assert.rejects(f.change(request), /managed update/);
  const { runReleaseServices } = await import('../scripts/lib/extension-services.ts');
  const alternateSite = { ...f.site, defaultLocale: 'en', locales: ['en', 'ru'] };
  await assert.rejects(runReleaseServices({ ...f.ctx, site: alternateSite }, plan, { databaseUrl: f.url }), /approval changed/);
  await untouched();
  delete installed.approval.service;
  await f.save();
  await assert.rejects(runReleaseServices(f.ctx, plan, { databaseUrl: f.url }), /service approval|changed/);
  await untouched();
  installed.approval.service = true;
  await f.save();
  // A stale journal ID must never fall back to an unbound maintenance run.
  await assert.rejects(runReleaseServices(f.ctx, plan, {
    databaseUrl: f.url, operationId: '4a64e01c-e172-46b4-a612-d5a7c023d80f',
  }), /service failed/);
  await untouched();
  const previous = process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE;
  process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE = 'must-not-inherit';
  try {
    await runReleaseServices(f.ctx, plan, { databaseUrl: f.url });
  } finally {
    if (previous === undefined) delete process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE;
    else process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE = previous;
  }
  assert.equal((await f.registry.readActiveRelease()).generation, generation);
  assert.equal((await f.client`SELECT title FROM notes_entries`)[0].title, 'ready');
  assert.equal(await readFile(taskMarker, 'utf8'), 'service');
  await assert.rejects(readFile(appMarker), { code: 'ENOENT' });
  const repeated = await f.plan(request);
  assert.deepEqual(repeated.pending, []);
  assert.deepEqual(repeated.tasks, []);
  await runReleaseServices(f.ctx, repeated, { databaseUrl: f.url });
  assert.equal(await readFile(taskMarker, 'utf8'), 'service');
  assert.equal((await f.client`SELECT COUNT(*)::int AS n FROM notes_entries`)[0].n, 1);
  await f.change(request);

  // The next version only needs DDL. It must not import its service bundle
  // or require additional JS privileges for a task already in the journal.
  const next = await f.add({
    name: 'notes', version: '1.0.1', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    migrations: [
      { id: 'notes-0000-notes', path: 'migrations/0000_notes.sql' },
      { id: 'notes-0001-locale', path: 'migrations/0001_locale.sql' },
    ],
    backfills: [{ id: 'notes-populate', version: 1 }],
  }, {
    'migrations/0000_notes.sql': 'CREATE TABLE notes_entries (id serial PRIMARY KEY, title text NOT NULL);',
    'migrations/0001_locale.sql': "ALTER TABLE notes_entries ADD COLUMN locale text NOT NULL DEFAULT 'ru';",
    'server/index.js': 'throw Error("unexpected server")',
    'service/index.js': 'throw Error("unauthorized service")',
  }, { sql: true, data: installed.approval.data, media: installed.approval.media });
  const update = await f.plan({ key, action: 'update', sha256: next.sha256 });
  assert.equal(update.pending.length, 1);
  assert.deepEqual(update.tasks, []);
  await runReleaseServices(f.ctx, update, { databaseUrl: f.url });
  assert.equal((await f.client`SELECT locale FROM notes_entries`)[0].locale, 'ru');
});

test('the official CMS initializes an Empty schema through signed SQL and historical backfills', {
  ...postgresOnly, timeout: 120000,
}, async t => {
  const { buildFixture } = await import('./helpers/extension-build.ts');
  const { testCatalog } = await import('./helpers/extension-catalog.ts');
  const { runReleaseServices } = await import('../scripts/lib/extension-services.ts');
  const { planReleaseChange, applyReleaseChange } = await import('../scripts/lib/extension-lifecycle.ts');
  const f = await updateFixture(t);
  const publisher = await buildFixture(t);
  const theme = await publisher.publish('packages/theme-default');
  const cms = await publisher.publish('modules/cms');
  const { dir } = await testCatalog(publisher, [theme, cms]);
  const ctx = { ...f.ctx, dir };
  const change = async (request: Parameters<typeof planReleaseChange>[1]) => {
    const { digest: confirm } = await planReleaseChange(ctx, request);
    return applyReleaseChange(ctx, request, { confirm, backup: async () => '1'.repeat(64) });
  };
  await change({ action: 'install', key: 'theme/default', sha256: theme.sha256 });
  await change({ action: 'enable', key: 'theme/default' });
  const key = 'module/cms';
  const installed = await change({ action: 'install', key, sha256: cms.sha256 });
  const request = { key, action: 'enable' as const };
  const plan = await planReleaseChange(ctx, request);
  assert.deepEqual(plan.tasks.map(task => task.id), ['cms-localized-settings', 'cms-search-index']);
  assert.equal(plan.pending.length, cms.manifest.migrations.length);
  assert.equal((await f.client`SELECT to_regclass('entries') AS rel`)[0].rel, null);
  await runReleaseServices(ctx, plan, { databaseUrl: f.url });
  assert.equal((await f.registry.readActiveRelease()).generation, installed);
  const entries = await f.client`SELECT id FROM _zveno_migrations
    WHERE id LIKE 'extension:module/cms:%' OR id LIKE 'cms-%' ORDER BY id`;
  assert.deepEqual(entries.map(row => row.id), [
    'cms-localized-settings-v1', 'cms-search-index-v1',
    ...cms.manifest.migrations.map(step => 'extension:module/cms:' + step.id),
  ]);
  assert.equal((await f.client`SELECT count(*)::int AS n FROM entries`)[0].n, 0);
  await change(request);
  await change({ action: 'disable', key });
  await change(request);
  const next = await f.registry.readActiveRelease();
  assert.ok(next.packages.some(p => p.manifest.name === 'cms' && p.enabled));
  assert.equal((await f.client`SELECT count(*)::int AS n FROM extension_migrations`)[0].n, cms.manifest.migrations.length);
});

test('unowned or ambiguously adopted task markers cannot be claimed by an overlapping package', postgresOnly, async t => {
  const f = await updateFixture(t);
  const old = await f.add({ name: 'cms', version: '0.1.0' }, { 'server/index.js': 'throw Error()' });
  const generation = await f.change(old.install);
  const hash = '0'.repeat(64);
  await f.client`INSERT INTO extension_adoptions (generation_id, source_hash, plan_digest, backup_ref, pinned_builtin)
    VALUES (${generation}, ${hash}, ${hash}, ${hash}, false)`;
  await f.client`INSERT INTO _zveno_migrations (id) VALUES ('cms-search-index-v1')`;
  const fields = {
    version: '0.1.1', capabilities: ['database' as const],
    entrypoints: { server: 'server/index.js' as const, service: 'service/index.js' as const },
    backfills: [{ id: 'cms-search-index', version: 1 }],
  };
  const collision = await f.add({ ...fields, name: 'cms-search' }, {
    'server/index.js': 'throw Error()', 'service/index.js': 'throw Error()',
  }, {
    data: { key: 'module/cms-search', tables: ['search_entries'], retention: [] },
    media: { formatVersion: 1, packageKey: 'module/cms-search', sources: [] },
  });
  await assert.rejects(f.plan(collision.install), /task owner/i);
  const { claimServiceTasks } = await import('@zveno/extension-runtime');
  await f.db.transaction(tx => claimServiceTasks(tx, old.key, fields.backfills));
  await assert.rejects(f.plan(collision.install), /task owner/i);
  assert.equal((await f.registry.readActiveRelease()).generation, generation);
});

test('operator preflights storage even when the only privileged step is a backfill', postgresOnly, async t => {
  const f = await updateFixture(t);
  const marker = join(f.temp, 'unexpected-service');
  const service = {
    name: 'notes', version: '1.0.0', capabilities: ['database' as const],
    entrypoints: { server: 'server/index.js' as const, service: 'service/index.js' as const },
    backfills: [{ id: 'notes-index', version: 1 }],
  };
  const entry = await f.add(service, {
    'server/index.js': 'throw Error()',
    'service/index.js': `import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "unexpected");`,
  }, { service: true });
  await assert.rejects(f.plan(entry.install), /storage policy/);
  const key = entry.key;
  entry.approval.data = { key, tables: ['notes'], retention: [] };
  entry.approval.media = { formatVersion: 1, packageKey: key, sources: [] };
  await f.save();
  await f.change(entry.install);
  const request = { key, action: 'enable' as const };
  const original = await f.plan(request);
  await f.client`INSERT INTO extension_data_policies (package_key, sha256, policy)
    VALUES (${key}, ${entry.sha256}, ${f.client.json({ key, tables: ['earlier'], retention: [] })})`;
  const { runReleaseServices } = await import('../scripts/lib/extension-services.ts');
  await assert.rejects(runReleaseServices(f.ctx, original, { databaseUrl: f.url }), /Incompatible retained data policy/);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});

test('a shadowed dependency prevents service initialization before any privileged write', postgresOnly, async t => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { runReleaseServices } = await import('../scripts/lib/extension-services.ts');
  const f = await updateFixture(t);
  const marker = join(f.temp, 'unexpected-service');
  const key = 'module/notes';
  const installed = await f.add({
    name: 'notes', version: '1.0.0', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    backfills: [{ id: 'notes-index', version: 1 }],
  }, {
    'server/index.js': 'throw Error()',
    'service/index.js': `import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "unexpected");
      export default [{id:'notes-index', version:1, async run() {}}];`,
  }, { service: true, data: { key, tables: ['notes'], retention: [] }, media: { formatVersion: 1, packageKey: key, sources: [] } });
  await f.change(installed.install);
  const plan = await f.plan({ key, action: 'enable' });
  const shadow = join(f.root, 'node_modules/drizzle-orm');
  await mkdir(shadow, { recursive: true });
  await writeFile(join(shadow, 'package.json'), JSON.stringify({ name: 'drizzle-orm', exports: './index.js' }));
  await writeFile(join(shadow, 'index.js'), 'export default {}');
  await assert.rejects(runReleaseServices(f.ctx, plan, { databaseUrl: f.url }), /service failed/);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
  assert.equal((await f.client`SELECT id FROM _zveno_migrations WHERE id LIKE 'notes-%'`).length, 0);
});
