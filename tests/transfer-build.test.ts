import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { editorial } from '../modules/cms/src/editorial.ts';
import type { SiteConfig } from '../packages/module-kit/src/index.ts';
import type { Manifest } from '../scripts/lib/site-transfer/manifest.ts';
import { assertCompatibleBuild, inspectBuild } from '../scripts/lib/site-transfer/site.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-build-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const files = ['bun.lock', 'site.config.ts', 'site.locales.ts', 'core.sql'];
  for (const file of files) await writeFile(join(root, file), 'original');
  const site: SiteConfig = {
    name: 'Test', locales: ['de', 'fr'], defaultLocale: 'de', modules: [],
    coreMigrations: [{ id: 'core', path: join(root, 'core.sql') }],
  };
  return { root, site, files };
}

test('transfer accounts for the configured site and migrations without requiring a CMS', async t => {
  const { root, site, files } = await fixture(t);
  const build = await inspectBuild(site, root);
  assert.deepEqual(build.metadata.modules, []);
  assert.deepEqual(build.migrationIds, ['core']);
  assert.deepEqual(build.metadata.locales, ['de', 'fr']);
  assert.deepEqual(await inspectBuild(site, root), build);
  for (const file of files) {
    await writeFile(join(root, file), 'changed');
    assert.notEqual((await inspectBuild(site, root)).metadata.buildId, build.metadata.buildId, file);
    await writeFile(join(root, file), 'original');
  }
  await writeFile(join(root, 'cms.config.ts'), 'unrelated inactive module');
  assert.deepEqual(await inspectBuild(site, root), build);
  for (const change of [{ name: 'Another site' }, { defaultLocale: 'fr' }, { locales: ['de'] }]) {
    assert.notEqual((await inspectBuild({ ...site, ...change }, root)).metadata.buildId, build.metadata.buildId);
  }
});

test('same-version changes to the active CMS types, taxonomy or config file affect buildId', async t => {
  const { root, site } = await fixture(t);
  const inspect = (extension = editorial) =>
    inspectBuild({ ...site, modules: [createCmsModule({ entryExtension: extension })] }, root);
  const initial = await inspect();
  assert.deepEqual(initial.metadata.modules, [{ name: 'cms', version: createCmsModule().version }]);
  const optional = editorial.contentTypes.map(type => ({
    ...type, fields: type.fields.map(field => ({ ...field, required: field.required })),
  }));
  assert.deepEqual(await inspect({ ...editorial, contentTypes: optional }), initial);
  assert.notEqual((await inspect({ ...editorial, taxonomies: [] })).metadata.buildId, initial.metadata.buildId);
  const types = editorial.contentTypes.map(type => ({ ...type, label: 'New label' }));
  assert.notEqual((await inspect({ ...editorial, contentTypes: types })).metadata.buildId, initial.metadata.buildId);
  await writeFile(join(root, 'cms.config.ts'), 'throw new Error("never import this file")');
  const legacy = await inspect();
  assert.notEqual(legacy.metadata.buildId, initial.metadata.buildId);
  await writeFile(join(root, 'cms.config.ts'), 'changed');
  assert.notEqual((await inspect()).metadata.buildId, legacy.metadata.buildId);
});

test('transfer only accepts the matching v1 build and all required migrations', async t => {
  const { root, site } = await fixture(t);
  const module = { name: 'gallery', version: '1', transferConfig: { sizes: [200, 400] } };
  const build = await inspectBuild({ ...site, modules: [module] }, root);
  const manifest: Manifest = {
    version: 1, ...build.metadata, migrations: [...build.migrationIds, 'extra-v1'],
    postgresVersion: 170011, files: [{ path: 'database.dump', size: 12, sha256: 'a'.repeat(64) }],
  };
  assertCompatibleBuild(manifest, build);
  const changed = await inspectBuild({ ...site, modules: [{ ...module, transferConfig: { sizes: [400] } }] }, root);
  assert.throws(() => assertCompatibleBuild(manifest, changed), /incompatible/);
  assert.throws(() => assertCompatibleBuild({ ...manifest, buildId: '0'.repeat(64) }, build), /incompatible/);
  assert.throws(() => assertCompatibleBuild({ ...manifest, migrations: [] }, build), /missing/);
  assert.equal(JSON.stringify(manifest).includes('sizes'), false);
});

test('module transfer data must round-trip through JSON without losing configuration', async t => {
  const { root, site } = await fixture(t);
  const module = { name: 'catalog', version: '1', transferConfig: { limit: Number.NaN } };
  await assert.rejects(inspectBuild({ ...site, modules: [module] }, root), /transfer.*catalog/i);
});
