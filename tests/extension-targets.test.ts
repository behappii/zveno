import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import type { ExtensionManifest, ReleasePackage } from '@zveno/extension-kit';
import { loadRelease, stageReleasePackage } from '@zveno/extension-runtime';
import { createTestApp } from './helpers/app.ts';
import { testPublisher } from './helpers/extension.ts';
import { buildFixture } from './helpers/extension-build.ts';

const site = { name: 'Site', modules: [], locales: ['ru', 'en'], defaultLocale: 'ru', coreMigrations: [] };
const property = { name: 'property', path: '/properties/:slug' };

test('a signed external target joins Builder and releases its routes and samples when disabled', {
  timeout: 60_000,
}, async t => {
  const { root, temp, publish } = await buildFixture(t);
  const source = join(temp, 'listings');
  await mkdir(join(source, 'src'), { recursive: true });
  for (const legal of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(legal, join(source, legal));
  await writeFile(join(source, 'package.json'), JSON.stringify({ type: 'module', version: '1.0.0' }));
  await writeFile(join(source, 'extension.json'), JSON.stringify({
    formatVersion: 1, name: 'listings', kind: 'module', version: '1.0.0', publisher: 'zveno',
    requires: { core: '^0.1.0', moduleKit: '^0.1.0' }, dependencies: {}, optionalDependencies: {},
    locales: [], migrations: [], capabilities: [], entrypoints: { server: 'server/index.js' }, builderTargets: [property],
  }));
  await writeFile(join(source, 'src/extension.ts'), `
    export default { name: 'listings', version: '1.0.0', builder: { targets: [{
      name: 'property', path: '/properties/:slug', label: 'Квартира',
      async samples(locale) { return [{ slug: 'sea', label: locale === 'ru' ? 'Побережье' : 'Coast' }]; },
      async resolve({ slug }) { return slug === 'sea' ? { price: 12500000 } : null; },
    }] } };`);
  const owner = await publish(source);
  await rm(source, { recursive: true });
  const builder = await publish('modules/builder');
  const theme = await publish('packages/theme-plain');
  for (const enabled of [true, false]) {
    const packages = [{ ...owner, enabled }, builder, theme];
    const loaded = await loadRelease(site, { generation: randomUUID(), packages }, root);
    const host = loaded.site.modules.find(m => m.name === 'builder')!;
    assert.deepEqual(host.publicPrefixes, enabled ? ['pages', 'properties'] : ['pages']);
    const { app, login } = await createTestApp({
      modules: loaded.site.modules, runtime: loaded.runtime,
      public: { assetBase: '', render: () => ({ head: '', body: 'Template' }) },
    });
    t.after(() => app.close());
    assert.equal(app.hasRoute({ method: 'GET', url: property.path }), enabled);
    assert.equal(app.hasRoute({ method: 'GET', url: '/:locale' + property.path }), enabled);
    const { headers } = await login('editor@zveno.local');
    const catalog = await app.inject({ url: '/api/builder/catalog', headers });
    assert.deepEqual(catalog.json().targets,
      enabled ? [{ key: 'listings/property', label: 'Квартира', path: property.path }] : []);
    const samples = await app.inject({ url: '/api/builder/targets/listings/property/samples?locale=en', headers });
    assert.equal(samples.statusCode, enabled ? 200 : 404, samples.body);
    if (enabled) assert.deepEqual(samples.json(), { samples: [{ slug: 'sea', label: 'Coast' }] });
  }
});

test('the loader checks signed target pairs before and after composition and grants prefixes only to the host', async t => {
  const { root } = await buildFixture(t);
  const { build, trust } = testPublisher();
  let version = 0;
  async function stage(name: string, declarations: Partial<ExtensionManifest>, fields: string, compose = '') {
    const identity = { name, version: '1.0.' + version++ };
    const archive = build({ ...identity, ...declarations }, {
      'server/index.js': `const module = { ...${JSON.stringify(identity)}, ${fields} }; export default module; ${compose}`,
    });
    const pkg = await stageReleasePackage(root, archive, trust);
    return { ...pkg, grants: [], enabled: true, source: 'offline' };
  }
  const load = (...packages: ReleasePackage[]) => loadRelease(site, { generation: randomUUID(), packages }, root);
  const ownerFields = "builder: { targets: [{name:'property', path:'/properties/:slug'}] }";
  const owner = await stage('listings', { builderTargets: [property] }, ownerFields);
  const layout = (extra: string, host = true) => stage('layout', host ? { builderHost: true } : {}, '',
    `export function compose([owner]) { ${extra} }`);
  const approved = "return [owner, { ...module, publicPrefixes: ['properties'] }];";
  await load(owner, await layout(approved));
  await assert.rejects(load(await stage('unsigned', {}, ownerFields)), /declarations.*unsigned/);
  await assert.rejects(load(await stage('moved', { builderTargets: [property] },
    ownerFields.replace('properties', 'changed'))), /declarations.*moved/);
  await assert.rejects(load(owner, await layout(approved, false)), /declarations.*layout/);
  await assert.rejects(load(owner, await layout("return [owner, { ...module, publicPrefixes: ['properties', 'extra'] }];")),
    /declarations.*layout/);
  await assert.rejects(load(owner, await layout('return [owner, module];')), /declarations.*layout/);
  await assert.rejects(load(owner, await stage('early', { builderHost: true }, "publicPrefixes: ['properties']",
    `export function compose([owner]) { ${approved} }`)), /declarations.*early/);
  await assert.rejects(load(await stage('empty', { builderHost: true }, '')), /composer/i);
  await assert.rejects(load(owner, await layout("owner.builder.targets[0].name = 'other'; " + approved)),
    /declarations.*listings/);
});
