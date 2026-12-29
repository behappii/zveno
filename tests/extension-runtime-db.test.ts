import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { releaseHostFixture } from './helpers/extension-host.ts';
import { publishIsland } from './helpers/extension-island.ts';
import { stageReleasePackage } from '@zveno/extension-runtime';
import { testPublisher } from './helpers/extension.ts';

test('Empty uses either a verified snapshot or the whole source site, without silent fallback or a rebuild', {
  timeout: 120_000, skip: process.env.TEST_EXTENSION_DB !== '1',
}, async t => {
  const host = await releaseHostFixture(t);
  const original = await host.shell();
  await assert.rejects(host.start(), /server_registry_failed/);
  await assert.rejects(host.start('unknown'), /server_configuration_failed/);
  const empty = await host.accept([]);
  await host.start();
  assert.equal((await host.get('/api/health')).headers.get('x-zveno-generation'), empty.id);
  const users = await host.publisher.publish('modules/site-users');
  const theme = await host.publisher.publish('packages/theme-plain');
  const island = await publishIsland(host.publisher);
  const next = await host.accept([users, theme, island]);
  assert.equal((await host.get('/api/health')).headers.get('x-zveno-generation'), empty.id);
  await host.start();
  const response = await host.get('/api/health');
  assert.equal(response.headers.get('x-zveno-generation'), next.id);
  assert.deepEqual((await response.json()).modules.sort(), ['counter@1.0.0', 'site-users@' + users.manifest.version]);
  assert.equal((await host.get('/account/login')).status, 200);
  const invalid = await host.get('/api/counter/error');
  assert.equal(invalid.status, 422);
  assert.equal((await invalid.json()).error.code, 'invalid_value');
  const { head } = await (await host.get('/api/counter/markup')).json();
  const urls = Array.from(String(head).matchAll(/(?:src|href)="([^"]+)"/g), m => m[1]);
  assert.equal(urls.length, 2);
  const url = '/themes/plain/' + theme.manifest.version + '/' + theme.manifest.files.find(f => f.path.endsWith('.css'))!.path;
  for (const asset of [...urls, url]) assert.equal((await host.get(asset)).status, 200);
  const other = await host.publisher.publish('packages/theme-default');
  await host.accept([users, other, island]);
  await host.start();
  for (const asset of [...urls, url]) assert.equal((await host.get(asset)).status, 200, asset);
  const previous = '/_extensions/' + next.id + '/' + island.sha256 + '/';
  for (const path of ['server/index.js', 'extension.json', 'islands/manifest.json']) {
    assert.equal((await host.get(previous + path)).status, 404);
  }
  await host.accept([users, other]);
  await host.start();
  for (const asset of [...urls, url]) assert.equal((await host.get(asset)).status, 404, asset);
  assert.equal(await host.shell(), original);
  await host.stop();
  await rm(join(host.volume, 'module/site-users', users.manifest.version, users.sha256, 'server/index.js'));
  await assert.rejects(host.start(), /server_registry_failed/);
  await host.start('source');
  assert.deepEqual((await (await host.get('/api/health')).json()).modules, []);
  assert.equal((await host.get('/account/login')).status, 404);
  assert.equal(await host.shell(), original);
});

test('a legacy theme produces an actionable compatibility category in the server process', {
  timeout: 120_000, skip: process.env.TEST_EXTENSION_DB !== '1',
}, async t => {
  const host = await releaseHostFixture(t);
  const { build, trust } = testPublisher();
  const legacy = await stageReleasePackage(host.publisher.root, build({
    name: 'legacy', version: '1.0.0', kind: 'theme', capabilities: ['ssr'],
    requires: { core: '^0.1.0', moduleKit: '^0.1.0', ssr: '^0.1.0' },
  }, {
    'server/index.js': 'export function render() {return { head: "", body: "" }}',
    'theme.json': JSON.stringify({
      name: 'legacy', version: '1.0.0', templates: ['cms/page'], blocks: [], settings: {},
      label: 'Legacy', description: 'Legacy',
    }),
  }), trust);
  await host.accept([{ ...legacy, source: 'offline', enabled: true, grants: ['ssr'] }]);
  await assert.rejects(host.start(), /server_release_ssr_incompatible/);
});
