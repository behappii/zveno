import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createUser } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { parseExtensionDescriptor } from '@zveno/extension-kit';
import type { ModuleDefinition } from '@zveno/module-kit';
import { withBuilder } from '@zveno/builder';
import { cmsModule } from '@zveno/cms';
import { bundleServer } from '../scripts/lib/build-extension-server.ts';
import { prepareModuleSeed } from '../scripts/lib/maintenance.ts';
import { siteMigrationPlan } from '../scripts/migrate.ts';
import { createTestApp } from './helpers/app.ts';
import { testSchema } from './helpers/database.ts';

const root = resolve(import.meta.dirname, '..');

test('only declared, local Svelte components become portable server handles', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zveno component '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const descriptor = parseExtensionDescriptor({
    name: 'notes', kind: 'module', publisher: 'zveno', version: '1.0.0', formatVersion: 1,
    requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
    entrypoints: { server: 'server/index.js', admin: 'admin/index.js' },
    capabilities: ['admin'], migrations: [], locales: [], dependencies: {}, optionalDependencies: {},
  });
  await mkdir(join(dir, 'src'));
  await mkdir(join(dir, 'admin'));
  await writeFile(join(dir, 'admin/Edit.svelte'), '<p>Edit</p>');
  const entry = join(dir, 'src/extension.ts');
  const source = (path: string) => `import { fileURLToPath } from 'node:url';
    export default { component: fileURLToPath(new URL('${path}', import.meta.url)) };`;
  await writeFile(entry, source('../admin/Edit.svelte'));
  const code = await bundleServer(dir, new Map(), descriptor);
  assert.ok(code.includes('zveno:notes/admin/Edit'));
  assert.ok(!code.includes('.svelte'));
  await writeFile(join(dir, 'admin/dev-test.svelte'), '<p>Local</p>');
  await symlink('Edit.svelte', join(dir, 'admin/Link.svelte'));
  for (const path of ['../templates/Edit.svelte', '../admin/../Edit.svelte', '../admin/Absent.svelte',
    '../admin/Link.svelte', '../admin/dev-test.svelte']) {
    await writeFile(entry, source(path));
    await assert.rejects(bundleServer(dir, new Map(), descriptor), /local path|component|ENOENT|resource|regular file/i);
  }
  await writeFile(entry, 'export default "./binding.node";');
  await assert.rejects(bundleServer(dir, new Map(), descriptor), /local path|native/i);
});

async function build(host: string, source: ModuleDefinition) {
  const dir = join(root, 'modules', source.name);
  const descriptor = parseExtensionDescriptor(JSON.parse(await readFile(join(dir, 'extension.json'), 'utf8')));
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  assert.equal(descriptor.version, pkg.version);
  assert.equal(descriptor.name, source.name);
  assert.equal(descriptor.version, source.version);
  assert.deepEqual(descriptor.locales, ['ru', 'en']);
  assert.deepEqual(descriptor.publicPrefixes, source.publicPrefixes);
  assert.deepEqual(descriptor.permissions, source.permissions!.map(p => p.name));
  assert.deepEqual(descriptor.templates, Object.keys(source.templates!));
  assert.deepEqual(descriptor.blocks, Object.keys(source.blocks!));
  assert.deepEqual(descriptor.builderBlocks, source.builder!.blocks!.map(block => block.name));
  assert.deepEqual(descriptor.blockAliases, source.blockAliases);
  assert.deepEqual(descriptor.migrations, source.migrations!.map(({ id, path }) => ({ id, path: relative(dir, path) })));
  const payload = new Map<string, Buffer>();
  for (const path of [...pkg.zveno.extensionAssets, ...descriptor.migrations.map(step => step.path)]) {
    payload.set(path, await readFile(join(dir, path)));
  }
  for (const locale of descriptor.locales) {
    const path = 'locales/' + locale + '.json';
    const bytes = await readFile(join(dir, path));
    assert.ok(Object.keys(JSON.parse(bytes.toString())).length);
    payload.set(path, bytes);
  }
  const code = await bundleServer(dir, payload, descriptor);
  assert.ok(!code.includes(root));
  assert.doesNotMatch(code.toString(), /\.svelte|node_modules|file:\/\/|@zveno\/(?:cms|builder)|from ["']vite/);
  payload.set('server/index.js', code);
  const out = join(host, source.name);
  for (const [path, data] of payload) {
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), data);
  }
  const imported = await import(join(out, 'server/index.js'));
  const module: ModuleDefinition = imported.default;
  assert.equal(module.name, source.name);
  assert.equal(module.version, source.version);
  assert.deepEqual(module.migrations, descriptor.migrations.map(({ id, path }) => ({ id, path: join(out, path) })));
  assert.deepEqual(module.admin!.menu, source.admin!.menu);
  assert.deepEqual(module.admin!.pages, source.admin!.pages.map(({ component, ...page }) => ({
    ...page, component: 'zveno:' + module.name + '/' + relative(dir, component).replace(/\.svelte$/, ''),
  })));
  for (const [role, handles] of Object.entries({
    admin: module.admin!.pages.map(page => page.component),
    blocks: Object.values(module.blocks!),
    templates: Object.values({ ...module.templates, ...module.optionalTemplates }),
  })) {
    assert.ok(handles.length > 0);
    for (const handle of handles) assert.ok(handle.startsWith(`zveno:${module.name}/${role}/`), handle);
  }
  return { module, compose: imported.compose as typeof withBuilder };
}

async function fixture(t: TestContext) {
  const host = await realpath(await mkdtemp(join(tmpdir(), 'zveno server ')));
  t.after(() => rm(host, { recursive: true, force: true }));
  await mkdir(join(host, 'node_modules/@zveno'), { recursive: true });
  for (const name of ['@zveno/module-kit', '@zveno/theme-kit', '@zveno/block-kit', '@zveno/db', '@zveno/design',
    'drizzle-orm', 'parse5', 'zod']) {
    await symlink(join(root, 'node_modules', name), join(host, 'node_modules', name), 'dir');
  }
  const { module: cms } = await build(host, cmsModule);
  const { module: builder, compose } = await build(host, withBuilder([])[0]);
  builder.validateComposition!({ modules: [builder], locales: ['ru'] });
  return { cms, compose };
}

test('portable CMS and Builder use host SDK errors and compose the same catalog without installed module sources', async t => {
  const { cms, compose } = await fixture(t);
  // Only the startup check for collisions with already saved page paths needs the DB.
  const db = { select: () => ({ from: () => ({ where: async () => [] }) }) };
  const modules = compose([{ ...cms, public: (app, context) => cms.public!(app, { ...context, db }) }]);
  assert.deepEqual(modules[0].admin, cms.admin);
  const { app, login } = await createTestApp({
    modules, public: { assetBase: '', render: () => ({ head: '', body: 'Template' }) },
  });
  t.after(() => app.close());
  const { headers } = await login('editor@zveno.local');
  const canvas = await app.inject({ url: '/api/cms/canvas', headers });
  assert.equal(canvas.statusCode, 200, canvas.body);
  assert.deepEqual(canvas.json().blocks.map(({ key }: { key: string }) => key).sort(),
    Object.keys(cms.blocks!).map(key => 'cms/' + key).sort());
  const catalog = await app.inject({ url: '/api/builder/catalog', headers });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.deepEqual(catalog.json().blocks.map(({ key }: { key: string }) => key).sort(),
    modules.flatMap(m => m.builder!.blocks!.map(b => m.name + '/' + b.name)).sort());
  const missing = await app.inject({ url: '/api/builder/targets/removed/item/samples', headers });
  assert.equal(missing.statusCode, 404, missing.body);
  assert.equal(missing.json().error.code, 'not_found');
  for (const name of ['fallback', 'search', 'contact', 'canvas', 'tokens', 'fonts', 'zveno']) {
    const css = await app.inject('/cms-assets/' + name + '.css');
    assert.equal(css.statusCode, 200, name);
    assert.match(css.headers['content-type']!, /text\/css/);
    assert.ok(css.body.length);
  }
});

test('packaged migrations, backfills and seed preserve the journal when switching back to sources', {
  skip: process.env.TEST_EXTENSION_DB !== '1',
}, async t => {
  const { cms, compose } = await fixture(t);
  const { url, connect, client } = await testSchema(t);
  const config = { name: 'Portable', locales: ['ru', 'en'], defaultLocale: 'ru', coreMigrations, modules: compose([cms]) };
  const prepared = siteMigrationPlan(config);
  await runMigrations(prepared.migrations, url, prepared);
  const db = connect();
  const { id } = await createUser(db, { email: 'seed@example.test', role: 'admin', passwordHash: null });
  await prepareModuleSeed(config)(db, id);
  const journal = () => client`SELECT id, applied_at FROM _zveno_migrations ORDER BY id`;
  const before = await journal();
  const source = siteMigrationPlan({ ...config, modules: withBuilder([cmsModule]) });
  await runMigrations(source.migrations, url, source);
  assert.deepEqual(await journal(), before);
  const [page] = await client`SELECT slug FROM entries WHERE locale = 'ru' AND status = 'published'`;
  assert.equal(page.slug, 'home');
  assert.equal((await client`SELECT id FROM builder_documents`).length, 0);
});
