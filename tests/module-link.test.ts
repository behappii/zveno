import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

const descriptor = {
  formatVersion: 1, kind: 'module', name: 'notes', version: '1.0.0', publisher: 'local',
  requires: { core: '^0.1.0', moduleKit: '^0.1.0' },
  dependencies: {}, optionalDependencies: {}, capabilities: [], locales: ['en'],
  entrypoints: { server: 'server/index.js' }, migrations: [],
};
const entry = `
  import { defineModule } from '@zveno/module-kit';
  import { writeFileSync } from 'node:fs';
  writeFileSync('imported', 'notes');
  export default defineModule({ name: 'notes', version: '1.0.0', requires: ['owner'] });
`;

// Each example owns a site and a sibling repository. Never change cwd, the environment
// or the source site's .zveno directory in the test runner.
async function example(t: TestContext, checks: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'zveno-links-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = join(root, 'site');
  const source = join(root, 'external module');
  await mkdir(join(source, 'src'), { recursive: true });
  await writeFile(join(source, 'extension.json'), JSON.stringify(descriptor));
  await writeFile(join(source, 'src/extension.ts'), entry);
  const transfer = 'scripts/lib/site-transfer';
  await mkdir(join(cwd, transfer), { recursive: true });
  for (const file of ['site.ts', 'files.ts']) await copyFile(join(transfer, file), join(cwd, transfer, file));
  await writeFile(join(cwd, 'bun.lock'), '{}');
  await writeFile(join(cwd, 'site.config.ts'), `
    export const siteConfig = {
      name: 'Local', locales: ['en'], defaultLocale: 'en', coreMigrations: [],
      modules: [{ name: 'owner', version: '1.0.0' }],
    };
  `);
  const script = `
    import assert from 'node:assert/strict';
    import * as fs from 'node:fs/promises';
    import { existsSync } from 'node:fs';
    import { resolve } from 'node:path';
    import { inspectBuild } from './scripts/lib/site-transfer/site.ts';
    import { siteConfig as site } from './site.config.ts';
    import { linkCommand, moduleLinksPath, readModuleLinks, withDevModules }
      from ${JSON.stringify(resolve('scripts/lib/module-link.ts'))};
    const source = '../external module';
    const entry = source + '/src/extension.ts';
    const manifest = source + '/extension.json';
    const descriptor = JSON.parse(await fs.readFile(manifest, 'utf8'));
    const link = (directory = source) => linkCommand(['link', directory], site);
    const unlink = (name = 'notes') => linkCommand(['unlink', name], site);
    const load = () => withDevModules(site);
    ${checks}
  `;
  const result = spawnSync(process.execPath, ['--no-env-file', '--no-install', '-e', script], {
    cwd, timeout: 10_000, encoding: 'utf8',
    env: { NODE_PATH: resolve('node_modules'), NODE_ENV: 'development', ZVENO_DEV_MODULES: '1' },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

test('linking stores private canonical paths without loading code or changing the exported build', t => example(t, `
  const build = await inspectBuild();
  assert.equal(await load(), site);
  assert.equal(existsSync('.zveno'), false);
  assert.match(await link(), /notes/);
  assert.equal(moduleLinksPath, resolve('.zveno/modules.json'));
  const links = [{ name: 'notes', directory: resolve(source) }];
  assert.deepEqual(await readModuleLinks(), links);
  assert.deepEqual(JSON.parse(await fs.readFile(moduleLinksPath, 'utf8')), links);
  assert.equal((await fs.stat(moduleLinksPath)).mode & 0o777, 0o600);
  assert.equal(existsSync('node_modules'), false);
  assert.equal(existsSync('imported'), false);
  const combined = await load();
  assert.deepEqual(combined.modules.map(m => m.name), ['owner', 'notes']);
  assert.deepEqual(site.modules.map(m => m.name), ['owner']);
  assert.equal(await fs.readFile('imported', 'utf8'), 'notes');
  assert.deepEqual(await inspectBuild(), build);
  await fs.rm(source, { recursive: true });
  assert.match(await unlink(), /notes/);
  assert.deepEqual(await readModuleLinks(), []);
  assert.equal(await load(), site);
  await assert.rejects(unlink(), /not linked/i);
`));

test('only the source Dev launcher can load linked code or depend on local state', t => example(t, `
  delete process.env.ZVENO_DEV_MODULES;
  delete process.env.NODE_ENV;
  await link();
  for (const [mode, enabled, release] of [
    ['development', '0', 'source'], ['test', '1', 'source'], ['production', '1', 'source'],
    ['development', '1', 'registry'], ['development', '1', 'invalid'],
  ]) {
    Object.assign(process.env, { NODE_ENV: mode, ZVENO_DEV_MODULES: enabled, ZVENO_RELEASE_MODE: release });
    assert.equal(await load(), site);
    if (mode === 'production' || release !== 'source') await assert.rejects(unlink(), /development/i);
  }
  await fs.writeFile(moduleLinksPath, 'broken');
  assert.equal(await load(), site);
  assert.equal(existsSync('imported'), false);
`));

test('rejects invalid arguments, wrong kinds and duplicate sources without replacing valid links', t => example(t, `
  for (const args of [['link'], ['link', ''], ['link', '-x'], ['unlink', '../notes'], ['unlink', 'a', 'b'], ['other', source]]) {
    await assert.rejects(linkCommand(args, site), /usage/i);
  }
  for (const patch of [{ name: 'owner' }, { kind: 'plugin' }, { name: '../notes' }, { formatVersion: 99 }]) {
    await fs.writeFile(manifest, JSON.stringify({ ...descriptor, ...patch }));
    await assert.rejects(link());
    assert.equal(existsSync(moduleLinksPath), false);
  }
  await fs.writeFile(manifest, JSON.stringify(descriptor));
  await link();
  await fs.cp(source, '../other', { recursive: true });
  await assert.rejects(link('../other'), /duplicate/i);
  site.modules.push({ name: 'notes', version: '1.0.0' });
  await assert.rejects(load(), /duplicate/i);
  site.modules.pop();
  await fs.writeFile(manifest, JSON.stringify({ ...descriptor, name: 'renamed' }));
  await assert.rejects(load(), /name/i);
  assert.equal(existsSync('imported'), false);
  await unlink();
`));

test('composes all static and linked owners before ordering dependencies', t => example(t, `
  await link();
  const second = '../second';
  await fs.cp(source, second, { recursive: true });
  await fs.writeFile(second + '/extension.json', JSON.stringify({ ...descriptor, name: 'second' }));
  await fs.writeFile(second + '/src/extension.ts', "export default { name: 'second', version: '1.0.0' };");
  await link(second);
  await fs.writeFile(entry, \`
    const definition = { name: 'notes', version: '1.0.0', requires: ['second'] };
    export default definition;
    export function compose(owners) {
      return [...owners.map(m => ({ ...m, active: true })), definition];
    }
  \`);
  const combined = await load();
  assert.deepEqual(combined.modules.map(m => m.name), ['owner', 'second', 'notes']);
  assert.equal(combined.modules[0].active, true);
  assert.equal(site.modules[0].active, undefined);
`));

for (const [problem, code, pattern] of [
  ['different version', "export default { name: 'notes', version: '2.0.0' };", /identity/i],
  ['missing dependency', "export default { name: 'notes', version: '1.0.0', requires: ['gone'] };", /dependency/i],
  ['reserved path', "export default { name: 'notes', version: '1.0.0', publicPrefixes: ['admin'] };", /conflict/i],
  ['removed owner', "export default { name: 'notes', version: '1.0.0' }; export function compose() { return []; }", /composer/i],
  ['modified owner identity', `
    const self = { name: 'notes', version: '1.0.0' };
    export default self;
    export function compose(owners) {
      owners[0].version = '2.0.0';
      return [...owners, self];
    }
  `, /composer/i],
] as const) {
  test('linked module refuses ' + problem, t => example(t, `
    await fs.writeFile(entry, ${JSON.stringify(code)});
    await link();
    await assert.rejects(load(), ${pattern});
  `));
}

test('rejects a second SDK before loading linked code', t => example(t, `
  const sdk = source + '/node_modules/@zveno/module-kit';
  await fs.mkdir(sdk, { recursive: true });
  await fs.writeFile(sdk + '/index.js', 'export const defineModule = m => m;');
  await link();
  await assert.rejects(load(), /site SDK/);
  assert.equal(existsSync('imported'), false);
`));

test('a concurrent writer cannot replace an in-progress update', t => example(t, `
  await link();
  const before = await fs.readFile(moduleLinksPath);
  const pending = moduleLinksPath + '.tmp';
  await fs.writeFile(pending, 'partial write', { flag: 'wx', mode: 0o600 });
  await assert.rejects(unlink(), /in progress/i);
  assert.deepEqual(await fs.readFile(moduleLinksPath), before);
  assert.equal(await fs.readFile(pending, 'utf8'), 'partial write');
  await fs.unlink(pending);
  await unlink();
  assert.deepEqual(await fs.readdir('.zveno'), ['modules.json']);
`));

test('refuses symlinks and hard links in both the trusted source and the local state', t => example(t, `
  await fs.symlink(source, '../alias');
  await assert.rejects(link('../alias'));
  for (const file of [manifest, entry, source + '/src']) {
    await fs.rename(file, file + '.original');
    await fs.symlink(resolve(file + '.original'), file);
    await assert.rejects(link());
    await fs.unlink(file);
    await fs.rename(file + '.original', file);
  }
  await fs.link(entry, '../copy');
  await assert.rejects(link());
  await fs.unlink('../copy');
  await link();
  await fs.rename(entry, entry + '.original');
  await fs.symlink(resolve(entry + '.original'), entry);
  await assert.rejects(load());
  assert.equal(existsSync('imported'), false);
  await fs.rename(moduleLinksPath, 'saved');
  await fs.symlink(resolve('saved'), moduleLinksPath);
  await assert.rejects(unlink());
  await fs.unlink(moduleLinksPath);
  await fs.link('saved', moduleLinksPath);
  await assert.rejects(readModuleLinks());
  await fs.unlink(moduleLinksPath);
  await fs.rename('.zveno', '../outside');
  await fs.symlink('../outside', '.zveno');
  await assert.rejects(link());
  assert.deepEqual(await fs.readdir('../outside'), []);
`));

test('invalid or public state cannot load code or be silently overwritten', t => example(t, `
  await link();
  const [record] = await readModuleLinks();
  await fs.chmod(moduleLinksPath, 0o644);
  await assert.rejects(load());
  await fs.chmod(moduleLinksPath, 0o600);
  for (const value of [
    '{', '{}', [record, record], [{ ...record, directory: source }],
    [{ ...record, directory: record.directory + '/.' }], [{ ...record, name: '../notes' }],
  ]) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await fs.writeFile(moduleLinksPath, text);
    await assert.rejects(readModuleLinks());
    await assert.rejects(link());
    assert.equal(await fs.readFile(moduleLinksPath, 'utf8'), text);
  }
  assert.equal(existsSync('imported'), false);
`));

test('rejects source roots under dist before writing link state', t => example(t, `
  const module = 'dist/admin/local';
  await fs.mkdir('dist/admin', { recursive: true });
  await fs.cp(source, module, { recursive: true });
  await fs.writeFile(module + '/marker', 'keep the source');
  await fs.symlink(resolve('dist'), 'output-alias');
  for (const directory of [module, 'output-alias/admin/local', '..']) {
    await assert.rejects(link(directory), /overlaps linked module source/i);
    assert.equal(await fs.readFile(module + '/marker', 'utf8'), 'keep the source');
    assert.equal(existsSync('.zveno'), false);
  }
`));

test('rejects a dist output alias into a linked module before loading code', t => example(t, `
  await fs.writeFile(source + '/marker', 'keep the source');
  await link();
  const before = await fs.readFile(moduleLinksPath, 'utf8');
  for (const output of [
    'dist/admin', 'dist/admin/assets', 'dist/islands', 'dist/islands/manifest.json',
    'dist/themes', 'dist/themes/default', 'dist/themes/default/1.0.0',
    'dist/themes/default/1.0.0/assets', 'dist/themes/default/1.0.0/server',
    'dist/default-1.0.0.zip',
  ]) {
    await fs.mkdir(resolve(output, '..'), { recursive: true });
    const target = /(?:\\.json|\\.zip)$/.test(output) ? source + '/marker' : source;
    await fs.symlink(resolve(target), output);
    await assert.rejects(link(), /overlaps linked module source/i);
    await assert.rejects(readModuleLinks(), /overlaps linked module source/i);
    await assert.rejects(load(), /overlaps linked module source/i);
    assert.equal(await fs.readFile(source + '/marker', 'utf8'), 'keep the source');
    assert.equal(await fs.readFile(moduleLinksPath, 'utf8'), before);
    assert.equal(existsSync('imported'), false);
    await fs.unlink(output);
  }
  await fs.rmdir('dist/admin');
  await fs.symlink(resolve(source), 'dist/admin');
  await unlink();
  assert.equal(await fs.readFile(source + '/marker', 'utf8'), 'keep the source');
`));

test('rejects state roots and supplied Dev output overlaps, including missing paths and aliases', t => example(t, `
  await fs.mkdir('.zveno', { mode: 0o700 });
  await fs.cp(source, '.zveno/module', { recursive: true });
  await fs.writeFile(source + '/marker', 'keep the source');
  await assert.rejects(link('.zveno/module'), /overlaps linked module source/i);
  await assert.rejects(linkCommand(['link', source], site, source + '/not-built'), /overlaps linked module source/i);
  await link();
  const links = await readModuleLinks();
  const before = await fs.readFile(moduleLinksPath, 'utf8');
  await fs.symlink(resolve('..'), '../dev-alias');
  const devRoot = '../dev-alias/external module/not-built';
  await assert.rejects(readModuleLinks(devRoot), /overlaps linked module source/i);
  await assert.rejects(withDevModules(site, links, devRoot), /overlaps linked module source/i);
  await fs.mkdir('../dev-tree');
  await fs.symlink(resolve(source), '../dev-tree/admin');
  await assert.rejects(readModuleLinks('../dev-tree'), /overlaps linked module source/i);
  const { assertLinkedSources } = await import(${JSON.stringify(resolve('scripts/lib/build-paths.ts'))});
  await assert.rejects(assertLinkedSources([devRoot], [source]), /overlaps linked module source/i);
  assert.equal(await fs.readFile(source + '/marker', 'utf8'), 'keep the source');
  assert.equal(await fs.readFile(moduleLinksPath, 'utf8'), before);
  assert.equal(existsSync('imported'), false);
`));

test('rejects hard-linked build output files before a write can overwrite the source', t => example(t, `
  const marker = source + '/src/marker';
  await fs.writeFile(marker, 'keep the source');
  const manifestOutput = 'dist/islands/manifest.json';
  await fs.mkdir(resolve(manifestOutput, '..'), { recursive: true });
  await fs.link(marker, manifestOutput);
  await assert.rejects(link(), /build output .*hard-linked/i);
  assert.equal(existsSync('.zveno'), false);
  await fs.unlink(manifestOutput);
  await link();
  const links = await readModuleLinks();
  const { assertLinkedSources } = await import(${JSON.stringify(resolve('scripts/lib/build-paths.ts'))});
  for (const output of [manifestOutput, 'dist/themes/default/1.0.0/theme.json', 'dist/default-1.0.0.zip']) {
    await fs.mkdir(resolve(output, '..'), { recursive: true });
    await fs.link(marker, output);
    assert.equal((await fs.stat(output)).ino, (await fs.stat(marker)).ino);
    await assert.rejects(assertLinkedSources([output], [source]), /build output .*hard-linked/i);
    await assert.rejects(readModuleLinks(), /build output .*hard-linked/i);
    await assert.rejects(withDevModules(site, links), /build output .*hard-linked/i);
    assert.equal(await fs.readFile(marker, 'utf8'), 'keep the source');
    assert.equal(existsSync('imported'), false);
    await fs.unlink(output);
  }
  assert.deepEqual(await readModuleLinks(), links);
`));

test('reads link state with broken sources and applies a captured link list', t => example(t, `
  const { readLinkState } = await import(${JSON.stringify(resolve('scripts/lib/module-link.ts'))});
  await link();
  const links = await readLinkState();
  await fs.writeFile(manifest, 'invalid');
  assert.deepEqual(await readLinkState(), links);
  await assert.rejects(readModuleLinks());
  await fs.writeFile(manifest, JSON.stringify(descriptor));
  await fs.rename(source, '../moved');
  assert.deepEqual(await readLinkState(), links);
  await assert.rejects(readModuleLinks());
  await unlink();
  await fs.rename('../moved', source);
  assert.deepEqual(await readLinkState(), []);
  assert.equal(await load(), site);
  assert.deepEqual((await withDevModules(site, links)).modules.map(module => module.name), ['owner', 'notes']);
`));
