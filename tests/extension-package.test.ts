import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { copyFile, cp, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const launcher = join(root, 'scripts/cms.mjs');
const source = join(root, 'modules/site-users');
const archive = 'dist/module-site-users-0.1.1.zip';
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME, BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR };

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'zveno-extension-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const moduleDir = join(dir, 'independent module');
  await cp(source, moduleDir, { recursive: true, filter: path => !['node_modules', 'dist', '.env'].includes(basename(path)) });
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(join(root, file), join(moduleDir, file));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const key = join(dir, 'test-key.pem');
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const trust = { publishers: new Map([['zveno', { publicKey }]]) };
  function build(env: NodeJS.ProcessEnv = { ZVENO_EXTENSION_SIGNING_KEY_FILE: key }) {
    const child = spawnSync(process.execPath, ['--no-env-file', '--no-install', launcher, 'module', 'build', moduleDir], {
      cwd: dir, env: { ...cleanEnv, ...env }, encoding: 'utf8', timeout: 15_000,
    });
    if (child.error) throw child.error;
    return { status: child.status, output: child.stdout + child.stderr };
  }
  return { dir, moduleDir, build, key, trust };
}

test('the publisher builds a portable, verifiable Site Users ZIP from an independent directory', async t => {
  const { dir, moduleDir, build, trust } = await fixture(t);
  for (const file of ['.env', 'src/dev.test.ts', 'site.config.ts', 'assets/local.txt']) {
    await mkdir(dirname(join(moduleDir, file)), { recursive: true });
    await writeFile(join(moduleDir, file), 'PRIVATE_LOCAL_VALUE');
  }
  const result = build();
  assert.equal(result.status, 0, result.output);
  const bytes = await readFile(join(dir, archive));
  const { verifyExtensionArchive } = await import('@zveno/extension-kit');
  const { manifest, files, sha256 } = await verifyExtensionArchive(bytes, trust);
  assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(manifest.name, 'site-users');
  assert.equal(manifest.version, '0.1.1');
  assert.deepEqual(manifest.publicPrefixes, ['account', 'site-users-assets']);
  assert.deepEqual(manifest.migrations, [{ id: 'site-users-0000', path: 'migrations/0000_site_users.sql' }]);
  assert.deepEqual([...files.keys()].sort(), [
    'LICENSE', 'THIRD_PARTY_NOTICES', 'assets/auth.css', 'locales/en.json', 'locales/ru.json',
    'migrations/0000_site_users.sql', 'server/index.js',
  ]);
  for (const [path, content] of files) {
    for (const forbidden of [root, dir, 'PRIVATE_LOCAL_VALUE', 'BEGIN PRIVATE KEY']) assert.ok(!content.includes(forbidden), path);
    if (path !== 'server/index.js') assert.deepEqual(content, await readFile(join(moduleDir, path)));
  }
  assert.doesNotMatch(files.get('server/index.js')!.toString(), /\.svelte|node_modules|file:\/\/|import\s+.*from ['"]vite/);
  const repeat = build();
  assert.equal(repeat.status, 0, repeat.output);
  assert.deepEqual(await readFile(join(dir, archive)), bytes);
});

test('missing keys and unsupported build inputs cannot replace a release', async t => {
  const { dir, moduleDir, build } = await fixture(t);
  const missing = build({});
  assert.equal(missing.status, 1);
  assert.match(missing.output, /ZVENO_EXTENSION_SIGNING_KEY_FILE/);
  const destination = join(dir, archive);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, 'previous release');
  const entry = join(moduleDir, 'src/extension.ts');
  await writeFile(join(moduleDir, 'site.config.ts'), 'export default "LOCAL_VALUE";');
  await writeFile(join(moduleDir, 'src/binding.node'), 'native fixture');
  for (const name of ['dev-test', 'local']) {
    await writeFile(join(moduleDir, 'src', name + '.ts'), 'export default "LOCAL_VALUE";');
  }
  for (const code of [
    '', 'import native from "./binding.node"; export default native;',
    'import other from "unlisted-package"; export default other;',
    'export default "/Users/example/Code/index.ts";',
    'import config from "../site.config.ts"; export default config;',
    'import local from "./local.ts"; export default local;',
    'export { default } from "./dev-test.ts";',
    'export default "/srv/project/index.ts";',
  ]) {
    await writeFile(entry, code);
    const failed = build();
    assert.equal(failed.status, 1, code);
    assert.match(failed.output, /Unsupported|Expected|local path|multiple output files/);
    assert.equal(await readFile(destination, 'utf8'), 'previous release');
  }
});

test('local paths in resources cannot replace a portable release', async t => {
  const { dir, moduleDir, build } = await fixture(t);
  const destination = join(dir, archive);
  await writeFile(join(moduleDir, 'assets/auth.css'), 'body { background: url("/media/logo.svg") }');
  const first = build();
  assert.equal(first.status, 0, first.output);
  const previous = await readFile(destination);
  for (const [file, content] of [
    ['assets/auth.css', 'body { background: url("file:///Users/example/logo.svg") }'],
    ['locales/en.json', JSON.stringify({ logo: 'C:\\Users\\example\\logo.svg' })],
    ['migrations/0000_site_users.sql', "SELECT '/srv/project/data.csv';"],
  ]) {
    const path = join(moduleDir, file);
    const original = await readFile(path);
    await writeFile(path, content);
    const failed = build();
    assert.equal(failed.status, 1, file);
    assert.match(failed.output, /local path/);
    assert.deepEqual(await readFile(destination), previous);
    await writeFile(path, original);
  }
});

test('a publisher key cannot be included as an asset or through a link', async t => {
  const { dir, moduleDir, build, key } = await fixture(t);
  const asset = join(moduleDir, 'assets/auth.css');
  const second = join(dir, 'alias.css');
  await link(asset, second);
  const alias = build();
  assert.equal(alias.status, 1);
  assert.match(alias.output, /regular file/);
  await rm(second);
  await rm(asset);
  await link(key, asset);
  assert.equal(build().status, 1, 'a hard link to the signing key must be rejected');
  await rm(asset);
  await copyFile(key, asset);
  assert.equal(build({ ZVENO_EXTENSION_SIGNING_KEY_FILE: asset }).status, 1);
  await rm(asset);
  await symlink(join(moduleDir, 'LICENSE'), asset);
  const linked = build();
  assert.equal(linked.status, 1);
  assert.match(linked.output, /link|regular file/i);
  await assert.rejects(readFile(join(dir, archive)), { code: 'ENOENT' });
});

test('the builder requires local file references and resolved platform resources to be portable', async t => {
  const { moduleDir, build } = await fixture(t);
  for (const [file, field] of [['package.json', 'zveno'], ['extension.json', 'migrations']]) {
    const path = join(moduleDir, file);
    const original = await readFile(path, 'utf8');
    const input = JSON.parse(original);
    if (field === 'zveno') delete input.zveno;
    else input.migrations = [];
    await writeFile(path, JSON.stringify(input));
    const result = build();
    assert.equal(result.status, 1, field);
    assert.match(result.output, /Missing bundled resource/);
    await writeFile(path, original);
  }
  await writeFile(join(moduleDir, 'src/extension.ts'), 'export default import.meta.resolve("vite");');
  const result = build();
  assert.equal(result.status, 1);
  assert.match(result.output, /Unsupported/);
});

test('verified Site Users runs with the production SDK without Vite or the module workspace', { timeout: 30_000 }, async t => {
  const { dir, moduleDir, build, trust } = await fixture(t);
  const result = build();
  assert.equal(result.status, 0, result.output);
  const host = join(dir, 'production host');
  await mkdir(host);
  await copyFile(join(dir, archive), join(host, 'release.zip'));
  await rm(moduleDir, { recursive: true });

  const { verifyExtensionArchive } = await import('@zveno/extension-kit');
  const { files } = await verifyExtensionArchive(await readFile(join(host, 'release.zip')), trust);
  for (const [path, bytes] of files) {
    const target = join(host, 'release', path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: 'wx' });
  }

  function run(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) {
    const child = spawnSync(process.execPath, ['--no-env-file', ...args], {
      cwd, env: { ...cleanEnv, ...env }, encoding: 'utf8', timeout: 20_000,
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, child.stdout + child.stderr);
  }
  const packages: Record<string, string> = {};
  for (const pkg of ['design', 'packages/kernel', 'packages/module-kit', 'packages/theme-kit', 'packages/block-kit', 'packages/db']) {
    const filename = basename(pkg) + '.tgz';
    run(join(root, pkg), ['pm', 'pack', '--ignore-scripts', '--quiet', '--filename', join(host, filename)]);
    packages['@zveno/' + basename(pkg)] = 'file:./' + filename;
  }
  const { dependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  await copyFile(join(root, 'bun.lock'), join(host, 'bun.lock'));
  await writeFile(join(host, 'package.json'), JSON.stringify({
    private: true, type: 'module', overrides: packages,
    dependencies: { ...packages, 'drizzle-orm': dependencies['drizzle-orm'], zod: dependencies.zod },
  }));
  run(host, ['install', '--offline', '--lockfile-only', '--ignore-scripts']);
  run(host, ['install', '--offline', '--frozen-lockfile', '--production', '--ignore-scripts', '--linker', 'isolated']);
  await copyFile(join(root, 'tests/fixtures/extension-consumer.mjs'), join(host, 'consumer.mjs'));
  const env: NodeJS.ProcessEnv = {};
  if (process.env.TEST_SITE_USERS_DB === '1') {
    const { testSchema } = await import('./helpers/database.ts');
    env.TEST_DATABASE_URL = (await testSchema(t)).url;
  }
  run(host, ['--no-install', 'consumer.mjs'], env);
});
