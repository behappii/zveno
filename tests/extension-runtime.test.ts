import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { loadRelease, stageReleasePackage } from '@zveno/extension-runtime';
import { testPublisher } from './helpers/extension.ts';
import { createTestApp } from './helpers/app.ts';

async function fixture(t: TestContext) {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-runtime-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'extensions');
  await symlink(resolve('node_modules'), join(temp, 'node_modules'), 'dir');
  const { build, trust } = testPublisher();
  const generation = randomUUID();
  const site = { name: 'Test', modules: [], coreMigrations: [], locales: ['ru', 'en'], defaultLocale: 'ru' };
  async function stage(archive: Buffer) {
    const { manifest, sha256 } = await stageReleasePackage(root, archive, trust);
    return { manifest, sha256, source: 'offline', enabled: true, grants: [...manifest.capabilities] };
  }
  return { root, generation, site, build, stage };
}

test('a managed page cannot depend on the author’s absolute Svelte source path', async t => {
  const { root, site, generation, build, stage } = await fixture(t);
  const pkg = await stage(build({
    name: 'notes', version: '1.0.0', requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
    capabilities: ['admin'], entrypoints: { server: 'server/index.js', admin: 'admin/index.js' },
  }, {
    'server/index.js': `export default { name: 'notes', version: '1.0.0', admin: {
      group: { label: 'Notes' }, menu: [], pages: [{path: 'edit', component: '/home/author/Edit.svelte'}] } };`,
    'admin/index.js': 'export function mount() { return () => {}; }',
  }));
  await assert.rejects(loadRelease(site, { generation, packages: [pkg] }, root), /source|component/i);
});

test('verifies approval, host compatibility and the whole inventory before importing any code', async t => {
  const { root, site, generation, build, stage } = await fixture(t);
  const a = await stage(build({ name: 'first', version: '1.0.0' }));
  const b = await stage(build({ name: 'next', version: '1.0.0', capabilities: ['database'] }));
  await assert.rejects(loadRelease(site, { generation: null, packages: [] }, root));
  await assert.rejects(loadRelease(site, { generation, packages: [a, { ...b, grants: [] }] }, root), /grants/);
  await assert.rejects(loadRelease({ ...site, modules: [{ name: 'first', version: '1' }] },
    { generation, packages: [a] }, root), /mix/);
  const incompatible = await stage(build({ name: 'third', version: '1.0.0', requires: { core: '9.0.0', moduleKit: '^0.1.0' } }));
  await assert.rejects(loadRelease(site, { generation, packages: [a, incompatible] }, root), /core/);
  const plugin = await stage(build({ name: 'remote', kind: 'plugin', version: '1.0.0' }));
  await assert.rejects(loadRelease(site, { generation, packages: [plugin] }, root), /isolated/);
  await rm(join(root, 'module/next/1.0.0', b.sha256, 'server/index.js'));
  await assert.rejects(loadRelease(site, { generation, packages: [a, b] }, root), e => e instanceof Error && !/unexpected import/.test(e.message));
  const empty = await loadRelease(site, { generation, packages: [a, b].map(p => ({ ...p, enabled: false })) }, root);
  assert.deepEqual(empty.site.modules, []);
});

test('rejects mismatched declarations and unexpected code supplied by a composer', async t => {
  const { root, site, generation, build, stage } = await fixture(t);
  for (const [i, body] of [
    'export default { name: "other", version: "1.0.0" };',
    'export default { name: "n1", version: "1.0.0", publicPrefixes: ["products"] };',
    'export default { name: "n2", version: "1.0.0", migrations: [{ id: "n2-0000", path: "/tmp/other" }] };',
    'export default { name: "n3", version: "1.0.0" }; export const compose = () => [];',
    'export default { name: "n4", version: "1.0.0" }; export const compose = () => [{name: "n4", version: "2.0.0"}];',
  ].entries()) {
    const pkg = await stage(build({ name: 'n' + i, version: '1.0.0' }, { 'server/index.js': body }));
    await assert.rejects(loadRelease(site, { generation, packages: [pkg] }, root), /identity|declarations|migration|composer/i);
  }
});

test('a shadowing SDK is rejected before the first package initializer runs', async t => {
  const { root, site, generation, build, stage } = await fixture(t);
  const pkg = await stage(build({ name: 'notes', version: '1.0.0' }));
  const sdk = join(root, 'node_modules/@zveno/module-kit');
  await mkdir(sdk, { recursive: true });
  await cp('packages/module-kit/package.json', join(sdk, 'package.json'));
  await cp('packages/module-kit/src', join(sdk, 'src'), { recursive: true });
  await assert.rejects(loadRelease(site, { generation, packages: [pkg] }, root), /SDK/);
});

test('two releases on the same host expose matching pages and API, with generation guards and one SDK', async t => {
  const { root, site, build, stage } = await fixture(t);
  let previous: string | undefined;
  for (const version of ['1.0.0', '1.1.0']) {
    const generation = randomUUID();
    const pkg = await stage(build({
      name: 'notes', version, requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
      capabilities: ['admin'], entrypoints: { server: 'server/index.js', admin: 'admin/index.js' },
    }, {
      'server/index.js': `import { defineModule, ApiError } from '@zveno/module-kit';
        export default defineModule({ name: 'notes', version: '${version}', admin: {
          group: { label: 'Notes' }, menu: [{label:'Edit',path:'edit',permission:'site.manage'}],
          pages: [{path: 'edit', component: 'zveno:notes/admin/Edit'}, {path:'edit/:id', component:'zveno:notes/admin/Edit'}] },
          register(app, context) {
            let writes = 0;
            app.get('/version', async () => ({ version: '${version}', writes }));
            app.get('/error', async () => { throw new ApiError(422, 'invalid_note', 'Invalid note'); });
            app.post('/save', { preHandler: context.auth.requirePermission('site.manage') }, async () => ({ writes: ++writes }));
          }
        });`,
      'admin/index.js': "export function mount(node) { node.textContent = '" + version + "'; return () => {}; }",
      'admin/chunks/edit.js': 'export default true', 'assets/logo.svg': '<svg/>',
    }));
    const { site: config, runtime } = await loadRelease(site, { generation, packages: [pkg] }, root);
    const { app, login } = await createTestApp({ modules: config.modules, runtime });
    t.after(() => app.close());
    const api = await app.inject('/api/notes/version');
    assert.equal(api.headers['x-zveno-generation'], generation);
    assert.deepEqual(api.json(), { version, writes: 0 });
    assert.equal((await app.inject('/api/notes/error')).statusCode, 422);
    assert.equal((await app.inject('/api/extensions/runtime')).statusCode, 401);
    const { headers } = await login('admin@zveno.local');
    const result = await app.inject({ url: '/api/extensions/runtime', headers });
    assert.equal(result.statusCode, 200);
    assert.ok(!result.body.includes(root));
    const { modules, locale } = result.json();
    assert.equal(locale, 'ru');
    assert.equal(modules[0].pages[1].permission, 'site.manage');
    const base = '/_extensions/' + generation + '/' + pkg.sha256 + '/';
    assert.equal(modules[0].entry, base + 'admin/index.js');
    assert.ok((await app.inject(modules[0].entry)).body.includes(version));
    assert.equal((await app.inject(base + 'admin/chunks/edit.js')).statusCode, 200);
    for (const path of ['server/index.js', 'extension.json', 'archive.zip', 'admin/chunks/other.js']) {
      assert.equal((await app.inject(base + path)).statusCode, 404);
    }
    const save = (extra: Record<string, string>) => app.inject({
      url: '/api/notes/save', method: 'POST', headers: { ...headers, ...extra },
    });
    const staleHeaders: Record<string, string>[] = [{}, { 'x-zveno-generation': previous ?? randomUUID() }];
    for (const stale of staleHeaders) {
      const conflict = await save(stale);
      assert.equal(conflict.statusCode, 409);
      assert.equal(conflict.json().error.code, 'stale_generation');
    }
    assert.equal((await save({ 'x-zveno-generation': generation, 'x-csrf-token': 'invalid' })).statusCode, 403);
    assert.deepEqual((await save({ 'x-zveno-generation': generation })).json(), { writes: 1 });
    previous = generation;
  }
  const { app, login } = await createTestApp({ modules: [] });
  t.after(() => app.close());
  const { headers } = await login('admin@zveno.local');
  assert.equal((await app.inject({
    method: 'POST', url: '/api/auth/logout', headers: { ...headers, 'x-zveno-generation': previous! },
  })).statusCode, 409);
});

test('a removed module still signals the new generation before a stale mutation can be retried', async t => {
  const generation = randomUUID();
  const { app } = await createTestApp({ modules: [], runtime: { generation, modules: new Map() } });
  t.after(() => app.close());
  const url = '/api/removed/item/5';
  const stale = await app.inject({ url, method: 'DELETE', headers: { 'x-zveno-generation': randomUUID() } });
  assert.equal(stale.headers['x-zveno-generation'], generation);
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().error.code, 'stale_generation');
  const absent = await app.inject(url);
  assert.equal(absent.headers['x-zveno-generation'], generation);
  assert.equal(absent.statusCode, 404);
});

test('rejects invalid page metadata before the first request can break admin navigation', async t => {
  const { root, site, generation, build, stage } = await fixture(t);
  const pkg = await stage(build({
    name: 'notes', version: '1.0.0', requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0' },
    capabilities: ['admin'], entrypoints: { server: 'server/index.js', admin: 'admin/index.js' },
  }, {
    'server/index.js': `export default { name: 'notes', version: '1.0.0', admin: { group: { label: 'Notes' },
      menu: [{path:'edit', label:'One'}, {path:'edit', label:'Two'}],
      pages: [{path:'edit', component:'zveno:notes/admin/Edit'}] } };`,
    'admin/index.js': 'export function mount() { return () => {}; }',
  }));
  await assert.rejects(loadRelease(site, { generation, packages: [pkg] }, root), /menu/i);
});
