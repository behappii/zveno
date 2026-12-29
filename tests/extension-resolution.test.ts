import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as kit from '@zveno/extension-kit';
import type { ExtensionManifest, ReleasePackage, ResolutionInput } from '@zveno/extension-kit';

const host = {
  core: '0.1.0', moduleKit: '0.1.0', admin: '0.1.0', ssr: '0.1.0',
  platform: 'linux', arch: 'x64', locales: ['ru', 'en'],
  permissions: ['site.manage'], migrationIds: ['core-0000-base'],
};
const requires = { core: '^0.1.0', moduleKit: '~0.1.0' };
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
function file(path: string, data = Buffer.from(path)) {
  return { path, size: data.length, sha256: digest(data) };
}
function release(key: string, version: string, fields: Partial<ExtensionManifest> = {}): ReleasePackage {
  const [kind, name] = key.split('/');
  const manifest = kit.parseExtensionManifest({
    formatVersion: 1, kind, name, version, publisher: 'zveno', requires,
    dependencies: {}, optionalDependencies: {}, locales: [], capabilities: [],
    entrypoints: { server: 'server/index.js' }, migrations: [],
    files: [file('server/index.js'), ...(fields.migrations ?? []).map(({ path }) => file(path))],
    ...fields,
  });
  return { manifest, sha256: digest(JSON.stringify(manifest)), source: 'local', enabled: true, grants: [] };
}
function resolve(current: ReleasePackage[], fields: Partial<ResolutionInput> = {}) {
  return kit.resolveRelease({ host, current, candidates: [], changes: [], ...fields });
}

test('only modules declare a Builder host or unique targets with one public prefix and slug', () => {
  const target = { name: 'property', path: '/properties/:slug' };
  assert.doesNotThrow(() => release('module/listings', '1.0.0', { builderTargets: [target] }));
  for (const builderTargets of [
    [{ ...target, name: 'other/property' }], [{ ...target, path: '/properties/details/:slug' }],
    [{ ...target, path: '/properties/:id' }], [target, { ...target, name: 'duplicate' }],
    [target, { ...target, path: '/apartments/:slug' }],
  ]) {
    assert.throws(() => release('module/listings', '1.0.0', { builderTargets }));
  }
  assert.throws(() => release('plugin/listings', '1.0.0', { builderTargets: [target] }));
  assert.throws(() => release('plugin/layout', '1.0.0', { builderHost: true }));
});

test('target prefixes are reserved only for active owners composed with one enabled Builder host', () => {
  const layout = release('module/layout', '1.0.0', { builderHost: true, publicPrefixes: ['pages'] });
  const routes = release('module/routes', '1.0.0', { publicPrefixes: ['properties'] });
  const owner = (prefix: string, key = 'module/listings') => release(key, '1.0.0', {
    builderTargets: [{ name: 'property', path: '/' + prefix + '/:slug' }],
  });
  const listings = owner('properties');
  assert.doesNotThrow(() => resolve([layout, listings]));
  assert.doesNotThrow(() => resolve([routes, listings]));
  assert.doesNotThrow(() => resolve([routes, listings, { ...layout, enabled: false }]));
  assert.doesNotThrow(() => resolve([routes, { ...listings, enabled: false }, layout]));
  assert.throws(() => resolve([routes, listings, { ...layout, enabled: false }], {
    changes: [{ key: 'module/layout', enabled: true }],
  }), /properties/);
  assert.throws(() => resolve([listings, layout, owner('properties', 'module/other')]), /properties/);
  for (const reserved of ['pages', 'ru', 'api']) {
    assert.throws(() => resolve([layout, owner(reserved)]), new RegExp(reserved));
  }
  const second = release('module/alternative', '1.0.0', { builderHost: true });
  assert.throws(() => resolve([layout, second]), /builder/i);
  assert.doesNotThrow(() => resolve([layout, { ...second, enabled: false }, listings]));
});

test('a plugin cannot silently upgrade pinned CMS and reports the full chain without loading JS or SQL', () => {
  const cms = release('module/cms', '1.0.0', {
    migrations: [{ id: 'cms-0000', path: 'migrations/0000_entries.sql' }],
  });
  const next = release('module/cms', '2.0.0');
  const plugin = release('plugin/news', '1.0.0', { dependencies: { 'module/feed': '^1.0.0' } });
  const feed = release('module/feed', '1.0.0', { dependencies: { 'module/cms': '^2.0.0' } });
  const input = {
    current: [cms], candidates: [next, feed, plugin], changes: [{ key: 'plugin/news', version: '1.0.0' }], host,
  };
  const before = structuredClone(input);
  for (const item of [...input.current, ...input.candidates]) {
    Object.defineProperty(item, 'files', { get() { assert.fail('resolver read the executable payload'); } });
  }
  assert.throws(() => kit.resolveRelease(input), /plugin\/news.*module\/feed.*module\/cms.*\^2\.0\.0.*1\.0\.0/);
  assert.deepEqual(input, before);
});

test('only explicit changes touch installed packages, including disabled ones and their grants', () => {
  const prior = release('module/cms', '1.0.0', { capabilities: ['media.read', 'files'] });
  prior.grants = ['media.read', 'files'];
  const archived = release('module/archive', '1.0.0', { dependencies: { 'module/absent': '0.1.0' } });
  archived.enabled = false;
  const cms = release('module/cms', '2.0.0', { capabilities: ['media.read', 'media.write'] });
  cms.grants = ['media.write'];
  const plugin = release('plugin/news', '1.0.0', {
    dependencies: { 'module/cms': '^2.0.0' }, capabilities: ['network'],
  });
  const current = [archived, prior];
  const candidates = [cms, plugin];
  assert.deepEqual(resolve(current, { candidates }).packages, [prior, archived]);
  const changes = [
    { key: 'plugin/news', version: '1.0.0', grants: ['network'] },
    { key: 'module/cms', version: '2.0.0' },
  ];
  const plan = resolve(current, { changes, candidates });
  assert.deepEqual(plan.packages, [
    { ...cms, grants: ['media.read'] }, { ...plugin, grants: ['network'] }, archived,
  ]);
  assert.deepEqual(resolve([...current].reverse(), {
    changes: [...changes].reverse(), candidates: [...candidates].reverse(),
  }), plan);
  assert.throws(() => resolve(current, { changes: [{ key: 'module/archive', enabled: true }] }), /module\/absent/);
  assert.throws(() => resolve(current, { changes: [{ key: 'module/cms', grants: ['database'] }] }), /database/);
  assert.throws(() => resolve(current, { changes: [{ key: 'module/cms', version: '^2.0.0' }], candidates }));
  assert.throws(() => resolve(current, { changes: [{ key: 'module/cms', version: '3.0.0' }] }), /3\.0\.0/);
  assert.deepEqual(resolve([]), { packages: [], skippedOptional: [] });
});

test('rejects duplicate names, ambiguous changes, reissued versions and unapproved publisher changes', () => {
  const prior = release('module/cms', '1.0.0', { capabilities: ['database'] });
  prior.grants = ['database'];
  const next = release('module/cms', '2.0.0', { publisher: 'other', capabilities: ['database'] });
  const change = { key: 'module/cms', version: '2.0.0' };
  const candidates = [next];
  assert.throws(() => resolve([prior, next]), /module\/cms/);
  assert.throws(() => resolve([prior], { candidates, changes: [change, change] }), /module\/cms/);
  assert.throws(() => resolve([prior], { candidates: [{ ...prior, sha256: 'a'.repeat(64) }] }), /SHA-256/);
  assert.throws(() => resolve([], { candidates: [next, { ...next, sha256: 'a'.repeat(64) }] }), /SHA-256/);
  assert.throws(() => resolve([prior], { candidates, changes: [change] }), /издател/i);
  const approved = { ...change, publisher: 'other' };
  assert.deepEqual(resolve([prior], { candidates, changes: [approved] }).packages, [next]);
  assert.throws(() => resolve([prior], { candidates, changes: [{ ...change, publisher: 'typo' }] }), /издател/i);
});

test('selects the highest compatible new dependency and backtracks over host, version and graph conflicts', () => {
  const app = release('module/app', '1.0.0', { dependencies: { 'module/lib': '^1.0.0' } });
  const second = release('module/second', '1.0.0', { dependencies: { 'module/lib': '~1.2.0' } });
  const lib = (version: string, fields?: Partial<ExtensionManifest>) => release('module/lib', version, fields);
  const selected = lib('1.2.10', { capabilities: ['database'] });
  const candidates = [
    lib('1.9.0'), lib('1.2.13', { requires: { ...requires, admin: '^2.0.0' } }),
    lib('1.2.12', { dependencies: { 'module/app': '1.0.0' } }),
    lib('1.2.11', { dependencies: { 'module/missing': '1.0.0' } }),
    { ...selected, grants: ['database'] }, lib('1.2.9'), lib('1.2.14-rc.2'),
  ];
  assert.deepEqual(resolve([app, second], { candidates }).packages, [selected, app, second]);
  assert.deepEqual(resolve([second, app], { candidates: [...candidates].reverse() }).packages, [selected, app, second]);
  assert.throws(() => resolve([app], { candidates: [lib('2.0.0')] }), /module\/app.*module\/lib.*\^1\.0\.0/);
  assert.throws(() => resolve([app], { candidates: [candidates[2]] }), /module\/app.*module\/lib.*module\/app/);
  assert.throws(() => resolve([app, selected], {
    changes: [{ key: 'module/lib', enabled: false }], candidates,
  }), /module\/app.*module\/lib.*отключ/i);
});

test('SemVer checks handle zero major, tilde, prerelease identifiers, large numbers and build metadata', () => {
  for (const [range, compatible, incompatible] of [
    ['^0.0.4', '0.0.4', '0.0.5'], ['^0.1.0', '0.1.7', '0.2.0'],
    ['~1.2.3', '1.2.4', '1.3.0'], ['^1.2.3', '1.9.0+build.2', '1.9.0-rc.1'],
    ['^1.2.3-rc.2', '1.2.3-rc.10', '1.2.4-rc.12'], ['~1.2.3-beta', '1.2.3', '1.2.3-alpha'],
    ['1.2.3', '1.2.3+build.1', '1.2.4'],
    ['9007199254740993.0.0', '9007199254740993.0.0', '9007199254740992.0.0'],
  ]) {
    const app = release('module/app', '1.0.0', { dependencies: { 'module/lib': range } });
    assert.doesNotThrow(() => resolve([app, release('module/lib', compatible)]), range);
    assert.throws(() => resolve([app, release('module/lib', incompatible)]), /module\/lib/, range);
  }
  const app = release('module/app', '1.0.0', { dependencies: { 'module/lib': '^1.0.0' } });
  const candidates = ['1.2.3+b', '1.2.3+a'].map(version => release('module/lib', version));
  assert.deepEqual(resolve([app], { candidates }), resolve([app], { candidates: [...candidates].reverse() }));
});

test('optional edges cannot change pins or form cycles and explain each skipped integration', () => {
  const app = release('module/app', '1.0.0', { optionalDependencies: {
    'module/missing': '1.0.0', 'module/old': '^2.0.0', 'module/off': '1.0.0',
    'module/plugin': '1.0.0', 'module/usable': '^1.0.0',
  } });
  const old = release('module/old', '1.0.0');
  const off = { ...release('module/off', '1.0.0'), enabled: false };
  const dependent = release('module/plugin', '1.0.0', { dependencies: { 'module/app': '^1.0.0' } });
  const usable = release('module/usable', '1.0.0');
  const plan = resolve([off, app, dependent, old, usable], { candidates: [release('module/missing', '1.0.0')] });
  assert.deepEqual(plan.packages, [usable, app, old, dependent, off]);
  assert.deepEqual(plan.skippedOptional.map(({ from, key }) => [from, key]), [
    ['module/app', 'module/missing'], ['module/app', 'module/off'], ['module/app', 'module/old'],
    ['module/app', 'module/plugin'],
  ]);
  for (const [i, expected] of [/отсутств/i, /отключ/i, /\^2\.0\.0.*1\.0\.0/, /цикл/i].entries()) {
    assert.match(plan.skippedOptional[i].reason, expected);
  }
});

test('checks each declared host API and platform before activating a package', () => {
  for (const api of ['core', 'moduleKit', 'admin', 'ssr']) {
    const app = release('module/app', '1.0.0', { requires: { ...requires, [api]: '^1.0.0' } });
    assert.throws(() => resolve([app]), new RegExp(api));
  }
  const app = release('module/app', '1.0.0', { requires: { ...requires, ssr: '^0.1.0', platforms: ['linux-x64'] } });
  assert.doesNotThrow(() => resolve([app]));
  assert.throws(() => resolve([app], { host: { ...host, ssr: undefined } }), /ssr/);
  assert.throws(() => resolve([app], { host: { ...host, arch: 'arm64' } }), /linux-arm64/);
  assert.throws(() => resolve([app], { host: { ...host, platform: 'darwin' } }), /darwin-x64/);
  assert.throws(() => resolve([app], { host: { ...host, core: '^0.1.0' } }), /core/);
});

test('signed prefixes protect the same translated product URLs and module namespaces as ModuleRegistry', async () => {
  const { createCmsModule, editorial, parsePublicPath, publicPath } = await import('@zveno/cms');
  const { ModuleRegistry } = await import('@zveno/module-kit/registry');
  const product = { name: 'product', path: '/products/:slug', fields: [], label: 'Товар' };
  const contentTypes = [...editorial.contentTypes, product];
  const module = createCmsModule({ entryExtension: { ...editorial, contentTypes } });
  const cms = release('module/cms', '1.0.0', { publicPrefixes: [...module.publicPrefixes] });
  const { publicPrefixes } = cms.manifest;
  assert.ok(publicPrefixes?.includes('products'));
  assert.doesNotThrow(() => resolve([cms]));
  for (const locale of host.locales) {
    for (const type of ['page', 'post', 'product']) {
      const entry = { locale, type, slug: 'camera' };
      const path = publicPath(entry, 'ru', contentTypes);
      assert.deepEqual(parsePublicPath(path, host.locales, 'ru', contentTypes), entry);
    }
  }
  for (const prefix of ['products', 'blog', 'category', 'search', 'api', 'themes', 'media', 'admin', 'ru']) {
    const owner = { name: 'shop', version: '1.0.0', publicPrefixes: [prefix] };
    const shop = release('module/shop', owner.version, { publicPrefixes: owner.publicPrefixes });
    assert.throws(() => new ModuleRegistry([module, owner], host.locales), new RegExp(prefix));
    assert.throws(() => resolve([shop, cms]), new RegExp(prefix));
    assert.doesNotThrow(() => resolve([cms, { ...shop, enabled: false }]));
  }
  assert.throws(() => resolve([], { host: { ...host, locales: ['media'] } }), /media/);
});

test('checks global block aliases, declared permissions and migration IDs independently of capabilities', () => {
  const shared = { blocks: ['image'], capabilities: ['media.read'] };
  const cms = release('module/cms', '1.0.0', {
    ...shared, blockAliases: { hero: 'image' }, permissions: ['entries.edit'],
    migrations: [{ id: 'cms-0000', path: 'migrations/0000_entries.sql' }],
  });
  assert.doesNotThrow(() => resolve([cms, release('module/news', '1.0.0', shared)]));
  assert.throws(() => resolve([cms, release('module/news', '1.0.0', {
    ...shared, blockAliases: { hero: 'image' },
  })]), /hero/);
  for (const permission of ['entries.edit', 'site.manage']) {
    assert.throws(() => resolve([cms, release('module/news', '1.0.0', { permissions: [permission] })]),
      new RegExp(permission));
  }
  const conflict = release('plugin/cms', '1.0.0', { migrations: cms.manifest.migrations });
  assert.throws(() => resolve([cms, conflict]), /cms-0000/);
  assert.throws(() => resolve([{ ...cms, enabled: false }, conflict]), /cms-0000/);
  // The new version no longer lists its old SQL. The journal still belongs to the module.
  assert.throws(() => resolve([cms], {
    candidates: [release('module/cms', '2.0.0'), conflict],
    changes: [{ key: 'module/cms', version: '2.0.0' }, { key: 'plugin/cms', version: '1.0.0' }],
  }), /cms-0000/);
  const core = release('module/core', '1.0.0', { migrations: [{ id: 'core-0000-base', path: 'migrations/0000_core.sql' }] });
  assert.throws(() => resolve([core]), /core-0000-base/);
  const replaced = release('module/cms', '2.0.0', {
    migrations: cms.manifest.migrations,
    files: [file('server/index.js'), file('migrations/0000_entries.sql', Buffer.from('new sql'))],
  });
  assert.throws(() => resolve([cms], {
    candidates: [replaced], changes: [{ key: 'module/cms', version: '2.0.0' }],
  }), /cms-0000/);
});

test('checks mandatory module templates from the authenticated theme.json, including archive and 404', () => {
  const cms = release('module/cms', '1.0.0', { templates: ['page', 'archive', '404'] });
  const bytes = Buffer.from(JSON.stringify({
    name: 'plain', version: '1.0.0', label: 'Plain', description: 'Plain', settings: {},
    blocks: [], templates: ['cms/page', 'cms/archive', 'cms/404'],
  }));
  const theme = release('theme/plain', '1.0.0', {
    requires: { ...requires, ssr: '^0.1.0' }, files: [file('server/index.js'), file('theme.json', bytes)],
  });
  const themeFiles = new Map([[theme.sha256, bytes]]);
  assert.doesNotThrow(() => resolve([theme, cms], { themeFiles }));
  assert.throws(() => resolve([theme, cms]), /theme\.json/);
  assert.throws(() => resolve([cms]), /cms\/page/);
  assert.throws(() => resolve([theme, cms], {
    themeFiles: new Map([[theme.sha256, Buffer.from(bytes.toString().replace('archive', 'changed'))]]),
  }), /theme\.json/);
  const builder = release('module/builder', '1.0.0', { templates: ['page'] });
  assert.throws(() => resolve([theme, cms, builder], { themeFiles }), /builder\/page/);
  const standalone = release('module/builder', '1.0.0', {
    templates: ['page'], requires: { ...requires, ssr: '^0.1.0' }, capabilities: ['ssr'],
    entrypoints: { server: 'server/index.js', ssr: 'ssr/index.js' },
    files: [file('server/index.js'), file('ssr/index.js')],
  });
  assert.throws(() => resolve([theme, cms, standalone], { themeFiles }), /builder\/page/);
  theme.manifest.capabilities = ['ssr'];
  assert.doesNotThrow(() => resolve([theme, cms, standalone], { themeFiles }));
  assert.throws(() => resolve([theme, cms, builder], { themeFiles }), /builder\/page/);
  assert.throws(() => resolve([standalone]), /builder\/page/);
});

test('the registry and resolver accept only local source labels and grants requested by the signed release', () => {
  const pkg = release('module/notes', '1.0.0', { capabilities: ['notes.read'] });
  pkg.grants = ['notes.read'];
  assert.equal(kit.packageKey(pkg), 'module/notes');
  assert.deepEqual(kit.parseReleasePackage({ ...pkg, position: 0 }), pkg);
  for (const patch of [
    { source: 'https://user:token@invalid.test' }, { source: 'x'.repeat(129) }, { sha256: 'z'.repeat(64) },
    { grants: ['notes.read', 'notes.read'] }, { grants: ['notes.write'] },
  ]) {
    assert.throws(() => kit.parseReleasePackage({ ...pkg, ...patch }));
    assert.throws(() => resolve([{ ...pkg, ...patch }]));
  }
});

test('bounds backtracking over an unsatisfiable catalog without touching the current pins', () => {
  const app = release('module/app', '1.0.0', { dependencies: { 'module/step0': '^1.0.0' } });
  const lib = release('module/lib', '1.0.0');
  const candidates: ReleasePackage[] = [];
  for (let i = 0; i < 12; i++) {
    for (const version of ['1.0.0', '1.1.0']) {
      const dependencies = i === 11 ? { 'module/lib': '^2.0.0' } : { ['module/step' + (i + 1)]: '^1.0.0' };
      candidates.push(release('module/step' + i, version, { dependencies }));
    }
  }
  assert.throws(() => resolve([app, lib], { candidates }), /4096.*точные версии/);
  assert.equal(lib.manifest.version, '1.0.0');
});

test('accepts verified module and theme archives without running their entrypoints', async () => {
  const { testPublisher } = await import('./helpers/extension.ts');
  const { build, trust } = testPublisher();
  const cms = await kit.verifyExtensionArchive(build({
    name: 'cms', version: '1.0.0', templates: ['page'], publicPrefixes: ['products'],
  }), trust);
  const theme = await kit.verifyExtensionArchive(build({
    kind: 'theme', name: 'plain', version: '1.0.0', requires: { ...requires, ssr: '^0.1.0' },
  }, {
    'server/index.js': 'throw Error("unexpected import")',
    'theme.json': JSON.stringify({
      name: 'plain', version: '1.0.0', label: 'Plain', description: 'Plain', settings: {},
      blocks: [], templates: ['cms/page'],
    }),
  }), trust);
  const current = [theme, cms].map(({ manifest, sha256 }) => ({ manifest, sha256, source: 'offline', enabled: true, grants: [] }));
  const themeFiles = new Map([[theme.sha256, theme.files.get('theme.json')!]]);
  const plan = resolve(current, { themeFiles });
  assert.deepEqual(plan.packages.map(kit.packageKey), ['module/cms', 'theme/plain']);
  const shop = release('module/shop', '1.0.0', { publicPrefixes: ['products'] });
  assert.throws(() => resolve([...current, shop], { themeFiles }), /products/);
});

test('publisher selection considers all enabled mandatory ranges and host support in either traversal order', () => {
  const app = release('module/app', '1.0.0', { dependencies: { 'module/lib': '^1.0.0' } });
  const second = release('module/second', '1.0.0', { dependencies: { 'module/lib': '~1.2.0' } });
  const off = { ...release('module/off', '1.0.0', { dependencies: { 'module/lib': '^2.0.0' } }), enabled: false };
  const supported = release('module/lib', '1.2.1', { publisher: 'alice' });
  const outside = release('module/lib', '1.9.0', { publisher: 'bob' });
  const unsupported = release('module/lib', '1.2.2', {
    publisher: 'bob', requires: { ...requires, platforms: ['linux-arm64'] },
  });
  const ambiguous = release('module/lib', '1.2.3', { publisher: 'bob' });
  for (const changes of [[{ key: 'module/second' }], []]) {
    const current = changes.length ? [second, app, off] : [app, off, second];
    for (const excluded of [outside, unsupported]) {
      const candidates = changes.length ? [excluded, supported] : [supported, excluded];
      assert.deepEqual(resolve(current, { candidates, changes }).packages, [supported, app, second, off]);
    }
    assert.throws(() => resolve(current, { candidates: [ambiguous, supported], changes }), /module\/lib.*издателей/);
    assert.throws(() => resolve(current, { candidates: [unsupported], changes }), /module\/lib.*linux-x64/);
  }
});

test('rejects ambiguous short block names only when the authenticated theme selects them', () => {
  const news = release('module/news', '1.0.0', { blocks: ['hero'] });
  const gallery = release('module/gallery', '1.0.0', { blocks: ['hero'] });
  const alias = release('module/alias', '1.0.0', { blocks: ['lead'], blockAliases: { hero: 'lead' } });
  function plan(blocks: string[], modules: ReleasePackage[]) {
    const bytes = Buffer.from(JSON.stringify({
      name: 'plain', version: '1.0.0', label: 'Plain', description: 'Plain', settings: {},
      blocks, templates: ['news/page'],
    }));
    const theme = release('theme/plain', '1.0.0', {
      requires: { ...requires, ssr: '^0.1.0' }, files: [file('server/index.js'), file('theme.json', bytes)],
    });
    return resolve([...modules, theme], { themeFiles: new Map([[theme.sha256, bytes]]) });
  }
  assert.doesNotThrow(() => plan(['news/hero', 'gallery/hero'], [news, gallery]));
  assert.doesNotThrow(() => plan(['alias/lead'], [news, alias]));
  assert.doesNotThrow(() => plan(['hero'], [news, { ...gallery, enabled: false }]));
  assert.doesNotThrow(() => plan(['hero'], [news, release('module/widget', '1.0.0', {
    blocks: ['hero'], blockAliases: {},
  })]));
  const builder = release('module/widget', '1.0.0', {
    blocks: ['hero', 'image'], builderBlocks: ['hero'],
  });
  assert.doesNotThrow(() => plan(['hero'], [news, builder]));
  assert.throws(() => plan(['image'], [builder, release('module/picture', '1.0.0', { blocks: ['image'] })]), /image/);
  for (const other of [gallery, alias]) {
    assert.throws(() => plan(['hero'], [news, other]), /hero/);
    assert.throws(() => plan(['hero'], [other, news]), /hero/);
  }
});

test('one valid transitive publisher is selected regardless of dependency names', () => {
  const alice = release('module/lib', '1.2.1', { publisher: 'alice' });
  const bob = release('module/lib', '1.9.0', { publisher: 'bob' });
  for (const key of ['module/helper', 'module/second']) {
    const app = release('module/app', '1.0.0', { dependencies: { 'module/lib': '^1.0.0', [key]: '1.0.0' } });
    const extra = release(key, '1.0.0', { dependencies: { 'module/lib': '~1.2.0' } });
    const candidates = [alice, bob, extra];
    assert.deepEqual(resolve([app], { candidates }).packages, [alice, extra, app]);
    assert.deepEqual(resolve([app], { candidates: [...candidates].reverse() }).packages, [alice, extra, app]);
  }
});

test('different versions of one upstream dependency can each allow a different publisher', () => {
  const alice = release('module/lib', '1.2.1', { publisher: 'alice' });
  const bob = release('module/lib', '1.9.0', { publisher: 'bob' });
  for (const key of ['module/helper', 'module/second']) {
    const flexible = release('module/app', '1.0.0', { dependencies: { 'module/lib': '^1.0.0', [key]: '^1.0.0' } });
    const extra = release(key, '1.0.0', { dependencies: { 'module/lib': '~1.2.0' } });
    const other = release(key, '1.1.0', { dependencies: { 'module/lib': '~1.9.0' } });
    assert.throws(() => resolve([flexible], { candidates: [alice, bob, extra, other] }), /module\/lib.*издателей/);
  }
});

test('a publisher conflict in a working transitive branch cannot be swallowed by retrying an older parent', () => {
  const app = release('module/app', '1.0.0', { dependencies: { 'module/helper': '^1.0.0' } });
  const helper = release('module/helper', '1.1.0', { dependencies: { 'module/lib': '^1.0.0' } });
  const fallback = release('module/helper', '1.0.0', { dependencies: { 'module/lib': '~1.2.0' } });
  const alice = release('module/lib', '1.2.1', { publisher: 'alice' });
  const bob = release('module/lib', '1.9.0', { publisher: 'bob' });
  assert.throws(() => resolve([app], { candidates: [alice, bob, helper, fallback] }),
    /module\/app.*module\/helper.*module\/lib.*издателей/);
  const broken = release('module/lib', '1.9.0', {
    publisher: 'bob', dependencies: { 'module/missing': '1.0.0' },
  });
  assert.deepEqual(resolve([app], { candidates: [alice, broken, helper, fallback] }).packages, [alice, helper, app]);
});

function independentDependencies() {
  const dependencies: Record<string, string> = {};
  const candidates: ReleasePackage[] = [];
  for (let i = 0; i < 12; i++) {
    const key = 'module/a' + i;
    dependencies[key] = '^1.0.0';
    candidates.push(release(key, '1.0.0'), release(key, '1.1.0'));
  }
  const alice = release('module/z', '1.0.0', { publisher: 'alice' });
  const bob = release('module/z', '2.0.0', { publisher: 'bob' });
  return { dependencies, candidates, alice, bob };
}

test('publisher checks prune incompatible releases before backtracking over independent dependencies', () => {
  const { dependencies, candidates, alice, bob } = independentDependencies();
  const app = release('module/app', '1.0.0', { dependencies: { ...dependencies, 'module/z': '1.0.0' } });
  const plan = resolve([app], { candidates: [...candidates, alice, bob] });
  assert.equal(plan.packages.length, 14);
  assert.deepEqual(plan.packages.find(pkg => pkg.manifest.name === 'z'), alice);

  const indirect = release('module/app', '1.0.0', { dependencies: { ...dependencies, 'module/parent': '1.0.0' } });
  const parent = release('module/parent', '1.0.0', { dependencies: { 'module/z': '1.0.0' } });
  const transitive = resolve([indirect], { candidates: [...candidates, parent, alice, bob] });
  assert.deepEqual(transitive.packages.find(pkg => pkg.manifest.name === 'z'), alice);

  const flexible = release('module/app', '1.0.0', { dependencies: { ...dependencies, 'module/parent': '^1.0.0' } });
  const other = release('module/parent', '1.1.0', { dependencies: { 'module/z': '1.0.0' } });
  const multiple = resolve([flexible], { candidates: [...candidates, parent, other, alice, bob] });
  assert.deepEqual(multiple.packages.find(pkg => pkg.manifest.name === 'z'), alice);
});

test('an older parent can drop the probed dependency unless another required path restores it', () => {
  const { dependencies, candidates, alice, bob } = independentDependencies();
  const app = release('module/app', '1.0.0', { dependencies: { ...dependencies, 'module/parent': '^1.0.0' } });
  const parent = release('module/parent', '1.1.0', { dependencies: { 'module/z': '1.0.0' } });
  const older = release('module/parent', '1.0.0');
  const catalog = [...candidates, parent, older, alice, bob];
  const plan = resolve([app], { candidates: catalog });
  assert.deepEqual(plan.packages.find(pkg => pkg.manifest.name === 'z'), alice);
  assert.deepEqual(plan.packages.find(pkg => pkg.manifest.name === 'parent'), parent);

  const bridge = release('module/bridge', '1.0.0', { dependencies: { 'module/z': '2.0.0' } });
  const alternative = release('module/parent', '1.0.0', { dependencies: { 'module/bridge': '^1.0.0' } });
  assert.throws(() => resolve([app], {
    candidates: [...candidates, parent, alternative, bridge, alice, bob],
  }), /module\/z.*издателей/);
});

test('keeps task IDs and every previous version marker unique even for disabled packages', () => {
  function jobs(key: string, id: string, version: number) {
    const pkg = release(key, '1.0.0', {
      capabilities: ['database'], entrypoints: { server: 'server/index.js', service: 'service/index.js' },
      backfills: [{ id, version }], files: [file('server/index.js'), file('service/index.js')],
    });
    return { ...pkg, grants: ['database'] };
  }
  const task = 'notes-a-0000-index';
  const base = jobs('module/notes', task, 3);
  assert.throws(() => resolve([base, { ...jobs('module/notes-a', task, 1), enabled: false }]), /Конфликт/);
  const old = release('module/notes-a', '1.1.0', {
    migrations: [{ id: task + '-v1', path: 'migrations/0000_notes.sql' }],
  });
  assert.throws(() => resolve([base, old]), /Конфликт/);
  assert.throws(() => resolve([base], { host: { ...host, migrationIds: [task + '-v2'] } }), /Конфликт/);
  assert.doesNotThrow(() => resolve([base, jobs('module/notes-a', task + '-extra', 1)]));
});
