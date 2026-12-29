import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { cmsModule } from '@zveno/cms';
import { loadRelease } from '@zveno/extension-runtime';
import type { ModuleBackfill } from '@zveno/module-kit';
import { buildFixture } from './helpers/extension-build.ts';

async function fixture(t: TestContext) {
  const { temp, root, publish } = await buildFixture(t);
  const dir = join(temp, 'independent module');
  await mkdir(join(dir, 'src'), { recursive: true });
  const descriptor = {
    formatVersion: 1, kind: 'module', publisher: 'zveno', name: 'notes', version: '1.0.0',
    requires: { core: '^0.1.0', moduleKit: '^0.1.0' }, dependencies: {}, optionalDependencies: {},
    capabilities: ['database'], locales: [], migrations: [],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    backfills: [{ id: 'notes-index', version: 1 }],
  };
  for (const [file, body] of Object.entries({
    LICENSE: 'MPL-2.0', THIRD_PARTY_NOTICES: 'test',
    'extension.json': JSON.stringify(descriptor),
    'package.json': JSON.stringify({ version: descriptor.version, type: 'module' }),
    'src/extension.ts': 'export { default } from "./index.ts";',
    'src/index.ts': 'export default { name: "notes", version: "1.0.0" };',
    'src/bridge.ts': 'export { default } from "./extension.ts";',
  })) await writeFile(join(dir, file), body);
  return { dir, root, descriptor, publish: () => publish(dir) };
}

test('publication, staging and application startup leave the service entry unevaluated', async t => {
  const { dir, root, publish } = await fixture(t);
  await writeFile(join(dir, 'src/service.ts'), `
    throw new Error('unexpected service import');
    export default [{ id: 'notes-index', version: 1, async run() {} }];
  `);
  const pkg = await publish();
  const service = await readFile(join(pkg.directory, 'service/index.js'), 'utf8');
  assert.match(service, /unexpected service import/);
  assert.ok(!service.includes(dir));
  const site = { name: 'Test', locales: ['ru'], defaultLocale: 'ru', coreMigrations: [], modules: [] };
  const loaded = await loadRelease(site, { generation: randomUUID(), packages: [pkg] }, root);
  assert.deepEqual(loaded.site.modules.map(m => m.name), ['notes']);
});

test('service builds require a dedicated ESM entry, reject application graphs and enforce publisher checks', { timeout: 30_000 }, async t => {
  const { dir, publish } = await fixture(t);
  const service = join(dir, 'src/service.ts');
  await assert.rejects(publish(), /service\.ts/);
  for (const [code, reason] of [
    ['export const tasks = [];', /default export/],
    ['export { default } from "./index.ts";', /application/i],
    ['export { default } from "./bridge.ts";', /application/i],
    ['export { default } from "unlisted-package";', /external dependency/],
    ['export default "/Users/example/Code/index.ts";', /local path/],
    ['export default import(process.env.SOURCE);', /dynamic dependency/],
  ] as const) {
    await writeFile(service, code);
    await assert.rejects(publish(), reason, code);
  }
  await writeFile(service, 'export default [];');
  await writeFile(join(dir, 'src/index.ts'), 'export { default } from "./service.ts";');
  await assert.rejects(publish(), /service entry/i);
});

for (const [folder, role, declaration] of [
  ['templates', 'ssr', 'templates: { probe: component }'],
  ['admin', 'admin', 'admin: { group: { label: "Notes" }, menu: [], pages: [{ path: "probe", component }] }'],
  ['islands', 'islands', 'islands: { probe: component }'],
]) {
  test(`the ${role} graph cannot include src/service.ts when it is a service entry`, { timeout: 30_000 }, async t => {
    const { dir, descriptor, publish } = await fixture(t);
    await mkdir(join(dir, folder));
    await writeFile(join(dir, 'src/extension.ts'), `import { fileURLToPath } from 'node:url';
      const component = fileURLToPath(new URL('../${folder}/Probe.svelte', import.meta.url));
      export default { name: 'notes', version: '1.0.0', ${declaration} };`);
    await writeFile(join(dir, 'src/service.ts'), 'export default [{ id: "notes-index", version: 1, async run() {} }];');
    await writeFile(join(dir, folder, 'Probe.svelte'),
      '<script>import tasks from "../src/service.ts"</script><div>{tasks[0].id}</div>');
    const release = {
      ...descriptor, capabilities: ['database', role],
      requires: { ...descriptor.requires, admin: '^0.1.0', ssr: '^0.1.0' },
      entrypoints: { ...descriptor.entrypoints, [role]: role === 'islands' ? 'islands/manifest.json' : role + '/index.js' },
    };
    const manifest = join(dir, 'extension.json');
    await writeFile(manifest, JSON.stringify(release));
    await assert.rejects(publish(), /service entry/i);
    if (role === 'islands') {
      await writeFile(join(dir, folder, 'Probe.svelte'),
        '<script>import Worker from "./work.ts?worker"</script><button onclick={() => new Worker()}>Start</button>');
      await writeFile(join(dir, folder, 'work.ts'), 'import tasks from "../src/service.ts"; self.postMessage(tasks[0].id);');
      // The publisher fixture retains only the tail of a worker's long Vite diagnostic.
      await assert.rejects(publish(), /service entry|extension-inputs\.ts/i);
    }
    // The same filename remains ordinary shared code for a module with no declared service.
    await writeFile(manifest, JSON.stringify({
      ...release, entrypoints: { ...release.entrypoints, service: undefined }, backfills: undefined,
    }));
    const legacy = await publish();
    assert.equal(legacy.manifest.entrypoints.service, undefined);
  });
}

test('CMS 0.1.1 ships only the two common tasks with their original journal keys', { timeout: 90_000 }, async t => {
  const { publish, temp } = await buildFixture(t);
  const { manifest, directory } = await publish('modules/cms');
  assert.equal(manifest.version, '0.1.1');
  assert.equal(manifest.version, cmsModule.version);
  assert.equal(manifest.entrypoints.service, 'service/index.js');
  const tasks = [
    { id: 'cms-localized-settings', version: 1 },
    { id: 'cms-search-index', version: 1 },
  ];
  assert.deepEqual(manifest.backfills, tasks);
  const path = join(directory, 'service/index.js');
  const code = await readFile(path, 'utf8');
  assert.ok(!code.includes(resolve('.')) && !code.includes(temp));
  assert.doesNotMatch(code, /\.svelte|node_modules|file:\/\/|seedCms|forms:purge|createCmsModule|cms-search-extra-types|cms-entry-routes/);
  assert.ok(!/src\/entries\/store|from ["']@zveno\/db["']/.test(code), 'The service should only need the supplied transaction and schema');
  const exported: readonly ModuleBackfill[] = (await import(path)).default;
  for (const list of [exported, cmsModule.maintenance!.backfills!]) {
    assert.deepEqual(list.map(({ id, version }) => ({ id, version })), tasks);
    assert.ok(list.every(task => typeof task.run === 'function'));
    assert.equal(list[1].allowForce, true);
  }
});
