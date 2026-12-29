import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPayloadPath, parseExtensionDescriptor, parseExtensionManifest,
} from '../packages/extension-kit/src/manifest.ts';

const requires = { core: '^0.1.0', moduleKit: '~0.1.0' };
const migration = { id: 'site-users-0000', path: 'migrations/0000_site_users.sql' };
const descriptor = {
  formatVersion: 1, kind: 'module', name: 'site-users', version: '0.1.0', publisher: 'zveno',
  requires, dependencies: { 'module/cms': '0.1.0' }, optionalDependencies: { 'theme/plain': '^0.2.1' },
  capabilities: ['media.read'], locales: ['ru', 'en'], entrypoints: { server: 'server/index.js' },
  migrations: [migration],
};
const file = (path: string) => ({ path, size: 1, sha256: 'a0'.repeat(32) });
const files = [
  'LICENSE', 'THIRD_PARTY_NOTICES', 'server/index.js', 'locales/ru.json', 'locales/en.json',
  migration.path, 'assets/auth.css',
].map(file);
const manifest = { ...descriptor, files };

test('only declared UI and island bundles may publish chunks and static assets', () => {
  const prepared = {
    ...manifest, requires: { ...requires, admin: '^0.1.0' },
    entrypoints: { ...descriptor.entrypoints, admin: 'admin/index.js', islands: 'islands/manifest.json' },
    files: [...files, ...['admin/index.js', 'admin/chunks/Edit-3q.js', 'admin/site.css', 'admin/font.woff2',
      'islands/manifest.json', 'islands/assets/Card-a1.js', 'islands/assets/icon.svg'].map(file)],
  };
  assert.deepEqual(parseExtensionManifest(prepared), prepared);
  for (const path of ['admin/chunks/edit.js', 'islands/assets/edit.js', 'islands/manifest.json']) {
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, file(path)] }));
  }
  for (const path of ['admin/test.map', 'admin/shell.html', 'islands/other.json', 'ssr/other.js',
    'admin/src/App.svelte', 'admin/.env', 'assets/executable.js', 'islands/raw.ts']) {
    assert.throws(() => parseExtensionManifest({ ...prepared, files: [...prepared.files, file(path)] }), path);
  }
  assert.throws(() => parseExtensionManifest({ ...prepared, files: prepared.files.filter(f => f.path !== 'islands/manifest.json') }));
});

test('parses the source descriptor and requires a separate complete inventory for the release', () => {
  assert.deepEqual(parseExtensionDescriptor(descriptor), descriptor);
  assert.deepEqual(parseExtensionManifest(manifest), manifest);
  assert.throws(() => parseExtensionDescriptor(manifest), /files/);
  for (const key of Object.keys(manifest)) {
    const incomplete = { ...manifest };
    Reflect.deleteProperty(incomplete, key);
    assert.throws(() => parseExtensionManifest(incomplete), new RegExp(key));
  }
});

test('rejects unknown formats, fields and invalid identifiers without coercion', () => {
  for (const patch of [
    { formatVersion: 2 }, { formatVersion: '1' }, { kind: 'widget' }, { name: '../site-users' },
    { publisher: '' }, { publisher: 'Acme Inc' }, { install: 'echo install' },
    { requires: { ...requires, unknown: '^1.0.0' } }, { requires: { core: '^1.0.0' } },
    { entrypoints: { ...descriptor.entrypoints, install: 'install.js' } },
    { migrations: [{ ...migration, sql: 'SELECT 1' }] },
    { locales: ['ru', 'ru'] }, { locales: ['../en'] }, { locales: ['en-US', 'en-us'] },
    { capabilities: ['media.read', 'media.read'] }, { capabilities: ['*'] },
  ]) assert.throws(() => parseExtensionDescriptor({ ...descriptor, ...patch }), JSON.stringify(patch));
});

test('accepts SemVer releases and only exact, caret or tilde requirements', () => {
  const version = '1.2.3-rc.1+build.02';
  assert.equal(parseExtensionDescriptor({ ...descriptor, version }).version, version);
  for (const invalid of ['01.0.0', '1.2', '1.2.3-', '1.2.3-00', '1.2.3-a..b', '1.2.3+', 'v1.0.0', '^1.0.0']) {
    assert.throws(() => parseExtensionDescriptor({ ...descriptor, version: invalid }), /version/);
  }
  for (const range of ['*', '1.x', '>=1.0.0', '^1.2', '~~1.2.3', '^0.1.0 || ^1.0.0', ' 0.1.0']) {
    assert.throws(() => parseExtensionDescriptor({ ...descriptor, requires: { ...requires, core: range } }), /core/);
    assert.throws(() => parseExtensionDescriptor({ ...descriptor, dependencies: { 'plugin/a': range } }), /dependencies/);
  }
});

test('dependencies use distinct kind/name keys and cannot refer to this package', () => {
  for (const key of ['cms', 'other/cms', 'module/../cms', 'module/site-users', 'theme/plain', '__proto__']) {
    assert.throws(() => parseExtensionDescriptor({ ...descriptor, dependencies: { [key]: '0.1.0' } }), key);
  }
  assert.throws(() => parseExtensionDescriptor({
    ...descriptor, optionalDependencies: { 'module/site-users': '0.1.0' },
  }));
});

test('only a plugin can omit its server, and a theme needs both theme.json and the SSR contract', () => {
  const plugin = { ...descriptor, kind: 'plugin', entrypoints: {}, locales: [], migrations: [], files: [] };
  assert.deepEqual(parseExtensionManifest(plugin), plugin);
  assert.throws(() => parseExtensionManifest({ ...plugin, kind: 'module' }), /server/);
  const theme = {
    ...plugin, kind: 'theme', requires: { ...requires, ssr: '^1.0.0' },
    entrypoints: descriptor.entrypoints, files: [file('server/index.js'), file('theme.json')],
  };
  assert.deepEqual(parseExtensionManifest(theme), theme);
  assert.throws(() => parseExtensionManifest({ ...theme, entrypoints: {} }), /server/);
  assert.throws(() => parseExtensionManifest({ ...theme, requires }), /ssr/);
  assert.throws(() => parseExtensionManifest({ ...theme, files: [file('server/index.js')] }), /theme.json/);
});

test('checks admin and SSR entrypoints against their own SDK requirements and canonical paths', () => {
  for (const key of ['admin', 'ssr']) {
    const path = `${key}/index.js`;
    const entrypoints = { ...descriptor.entrypoints, [key]: path };
    const data = { ...manifest, entrypoints, files: [...files, file(path)], requires: { ...requires, [key]: '^1.0.0' } };
    assert.deepEqual(parseExtensionManifest(data), data);
    assert.throws(() => parseExtensionManifest({ ...data, requires }), new RegExp(key));
    assert.throws(() => parseExtensionManifest({ ...data, entrypoints: { ...entrypoints, [key]: 'server/index.js' } }));
    assert.throws(() => parseExtensionManifest({ ...data, files }), new RegExp(path));
  }
});

test('SQL migrations are named for their owner and run in strictly increasing file order', () => {
  const next = { id: 'site-users-0001-sessions', path: 'migrations/0001_sessions.sql' };
  const migrations = [migration, next];
  assert.deepEqual(parseExtensionDescriptor({ ...descriptor, migrations }).migrations, migrations);
  for (const invalid of [
    [next, migration], [migration, migration], [migration, { ...next, id: migration.id }],
    [{ ...migration, id: 'other-0000' }], [{ ...migration, id: 'site-users-0000-' }],
    [{ ...migration, path: 'assets/auth.css' }],
    [{ ...migration, path: 'migrations/../0000_site_users.sql' }],
  ]) assert.throws(() => parseExtensionDescriptor({ ...descriptor, migrations: invalid }), /migrations/);
});

test('matches every locale, entrypoint and SQL file in both directions and rejects empty code', () => {
  for (const path of ['server/index.js', 'locales/en.json', migration.path]) {
    const remaining = files.filter(item => item.path !== path);
    assert.throws(() => parseExtensionManifest({ ...manifest, files: remaining }), new RegExp(path));
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...remaining, { ...file(path), size: 0 }] }));
  }
  for (const path of ['theme.json', 'admin/index.js', 'locales/de.json', 'migrations/0001_sessions.sql']) {
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, file(path)] }), new RegExp(path));
  }
});

test('accepts only portable extension payload paths and supported static assets', () => {
  for (const path of [
    ...files.map(item => item.path), 'theme.json', 'assets/fonts/Onest.woff2', 'assets/mark.svg',
    'assets/TRADEMARKS.ru.txt', 'assets/fonts/OFL.txt', 'assets/cover.webp', 'assets/logo.png',
  ]) assert.doesNotThrow(() => assertPayloadPath(path));
  for (const path of [
    '', '.', '..', '/assets/a.css', 'C:/assets/a.css', 'assets/../a.css', 'assets/./a.css', 'assets//a.css',
    'assets\\a.css', 'assets/a.css/', 'assets/a.css:evil.css', 'assets/a%2Fb.css', 'assets/a\0.css',
    'assets/con.css', 'assets/foo./a.css', 'assets/.env', 'assets/.git/a.css', 'assets/.hidden.css',
    'assets/node_modules/a.css', 'assets/tests/a.css', 'assets/a.test.css', 'assets/abc.spec.css',
    'assets/site.config.txt', 'assets/local.txt', 'assets/auth.local.css',
    'assets/x.node', 'assets/x.dll', 'assets/x.exe', 'assets/app.js', 'assets/app.js.map', 'assets/x.html',
    'extension.json', 'extension.sig', 'package.json', 'server/other.js', 'server/index.ts', 'README.md',
  ]) {
    assert.throws(() => assertPayloadPath(path), /путь/, JSON.stringify(path));
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, file(path)] }), /files/);
  }
});

test('bounds portable paths before indexing implicit directories', () => {
  const atLimit = 'assets/' + 'a'.repeat(250) + '/' + 'b'.repeat(250) + '.css';
  assert.equal(atLimit.length, 512);
  assert.doesNotThrow(() => assertPayloadPath(atLimit));
  for (const path of [atLimit.replace('a/', 'aa/'), 'assets/' + 'a'.repeat(252) + '.css', 'assets/' + 'x/'.repeat(15) + 'a.css']) {
    assert.throws(() => assertPayloadPath(path));
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, file(path)] }), /files/);
  }
});

test('rejects duplicate paths, conflicting directory case and file/directory conflicts in either order', () => {
  for (const paths of [
    ['assets/auth.css'], ['assets/Auth.css'], ['assets/icons/a.svg', 'assets/Icons/b.svg'],
    ['assets/one.css', 'assets/one.css/x.css'], ['assets/one.css/x.css', 'assets/ONE.css'],
  ]) assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, ...paths.map(file)] }), /files/);
});

test('validates sizes and lowercase SHA-256 digests without accepting additional metadata', () => {
  for (const patch of [
    { size: -1 }, { size: 0.5 }, { size: 2 ** 53 }, { size: '1' }, { sha256: 'a'.repeat(63) },
    { sha256: 'g'.repeat(64) }, { sha256: 'A'.repeat(64) }, { mode: 'link' },
  ]) {
    const extra = { ...file('assets/logo.png'), ...patch };
    assert.throws(() => parseExtensionManifest({ ...manifest, files: [...files, extra] }), /files/);
  }
});

test('checks signed host and module contracts before comparing packages', () => {
  const fields = {
    requires: { ...requires, platforms: ['linux-arm64', 'darwin-x64'] },
    publicPrefixes: ['account', 'site-users-assets'], templates: ['page', '404'], permissions: ['entries.edit'],
    blocks: ['image'], builderBlocks: ['image'], blockAliases: { hero: 'image' },
  };
  const source = { ...descriptor, ...fields };
  assert.deepEqual(parseExtensionDescriptor(source), source);
  assert.deepEqual(parseExtensionManifest({ ...source, files }), { ...source, files });
  for (const patch of [
    { requires: { ...requires, platforms: [] } }, { requires: { ...requires, platforms: ['linux/../../x64'] } },
    { requires: { ...requires, platforms: ['linux-x64', 'linux-x64'] } },
    { publicPrefixes: ['products', 'products'] }, { publicPrefixes: ['products/:slug'] },
    { blocks: ['image', 'image'] }, { blocks: ['other/image'] }, { blockAliases: { hero: 'absent' } },
    { builderBlocks: ['other'] }, { builderBlocks: ['image', 'image'] }, { builderBlocks: ['news/image'] },
    { blockAliases: { ['__proto__']: 'image' } }, { blockAliases: { 'bad/alias': 'image' } },
    { templates: ['cms/page'] }, { templates: ['404', '404'] }, { permissions: ['*'] },
    { permissions: ['entries.edit', 'entries.edit'] },
  ]) assert.throws(() => parseExtensionDescriptor({ ...source, ...patch }), JSON.stringify(patch));
});
