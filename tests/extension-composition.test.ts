import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import test from 'node:test';
import { loadRelease } from '@zveno/extension-runtime';
import { kernelPermissions } from '@zveno/kernel';
import { loadReleaseTheme } from '@zveno/kernel/themes/release';
import { buildFixture } from './helpers/extension-build.ts';

async function themeSource(t: Parameters<typeof buildFixture>[0]) {
  const { publish, temp } = await buildFixture(t);
  const source = join(temp, 'standalone');
  await cp('packages/theme-plain', source, {
    recursive: true, filter: path => !['.env', 'node_modules', 'dist'].includes(basename(path)),
  });
  for (const legal of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(legal, join(source, legal));
  const original = await publish(source);
  const archive = join(temp, 'dist', 'theme-plain-' + original.manifest.version + '.zip');
  const bytes = await readFile(archive);
  return { source, async rejected(reason: RegExp) {
    await assert.rejects(publish(source), reason);
    assert.deepEqual(await readFile(archive), bytes);
  } };
}

test('generated theme assets cannot carry local paths into a signed release', { timeout: 30_000 }, async t => {
  const { source, rejected } = await themeSource(t);
  await writeFile(join(source, 'assets/header.css'), 'body { background:url("file:///Users/example/logo.svg") }');
  await rejected(/local path/);
});

test('the publisher rejects an undeclared executable capability before signing', { timeout: 30_000 }, async t => {
  const { source, rejected } = await themeSource(t);
  const path = join(source, 'extension.json');
  const theme = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...theme, capabilities: [] }));
  await rejected(/ssr/i);
});

test('signed CMS, Builder, Site Users and either standalone theme run together on an Empty base', { timeout: 90_000 }, async t => {
  const { root, publish } = await buildFixture(t);
  const modules = [];
  for (const name of ['cms', 'builder', 'site-users']) {
    const pkg = await publish('modules/' + name);
    modules.push(pkg);
    if (name === 'site-users') continue;
    assert.ok(pkg.manifest.files.some(f => f.path.startsWith('admin/chunks/') && f.path.endsWith('.js')));
    for (const path of ['server/index.js', 'admin/index.js', 'ssr/index.js']) {
      const file = await readFile(join(pkg.directory, path), 'utf8');
      assert.ok(!file.includes(process.cwd()), path);
      assert.ok(!file.includes('file:///'), path);
    }
  }
  for (const name of ['default', 'plain']) {
    const theme = await publish('packages/theme-' + name);
    const generation = randomUUID();
    const loaded = await loadRelease(
      { name: 'Site', modules: [], locales: ['ru', 'en'], defaultLocale: 'ru', coreMigrations: [] },
      { generation, packages: [...modules, theme] }, root, kernelPermissions.map(p => p.name),
    );
    assert.deepEqual(loaded.site.modules.map(m => m.name).sort(), ['builder', 'cms', 'site-users']);
    const renderer = await loadReleaseTheme(loaded.themeDir!, loaded.site.modules, loaded.ssr, loaded.assetBases, loaded.site);
    assert.equal(renderer.name, name);
    assert.ok(renderer.supports?.('builder/page'));
    assert.ok(renderer.supports?.('cms/page'));
  }
});

test('prepared browser and SSR components cannot import project-local settings or sibling source', { timeout: 40_000 }, async t => {
  const { temp, publish } = await buildFixture(t);
  const root = join(temp, 'standalone');
  await mkdir(join(root, 'src'), { recursive: true });
  for (const legal of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(legal, join(root, legal));
  await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.0.0', type: 'module' }));
  for (const dir of [root, temp]) await writeFile(join(dir, 'site.config.ts'), 'export const name = "fixture-setting";');
  for (const [component, role, declaration] of [
    ['admin', 'admin', "admin:{group:{label:'Probe'},menu:[],pages:[{path:'probe', component}]}"],
    ['templates', 'ssr', 'templates:{probe:component}'],
    ['islands', 'islands', 'islands:{probe:component}'],
  ]) {
    await mkdir(join(root, component));
    await writeFile(join(root, 'extension.json'), JSON.stringify({
      formatVersion: 1, kind: 'module', publisher: 'zveno', version: '1.0.0', name: 'probe-' + role,
      requires: { core: '^0.1.0', moduleKit: '^0.1.0', admin: '^0.1.0', ssr: '^0.1.0' },
      dependencies: {}, optionalDependencies: {}, locales: [], migrations: [], capabilities: [role],
      entrypoints: { server: 'server/index.js', [role]: role === 'islands' ? 'islands/manifest.json' : role + '/index.js' },
    }));
    await writeFile(join(root, 'src/extension.ts'), `import {fileURLToPath} from 'node:url';
      const component = fileURLToPath(new URL('../${component}/Probe.svelte', import.meta.url));
      export default {name:'probe-${role}',version:'1.0.0',${declaration}};`);
    for (const prefix of ['../', '../../']) {
      await writeFile(join(root, component, 'Probe.svelte'),
        `<script>import {name} from '${prefix}site.config.ts'</script><div>{name}</div>`);
      await assert.rejects(publish(root), /Unsupported extension input/, role);
    }
    if (role === 'islands') {
      const dir = join(root, component);
      await writeFile(join(dir, 'Probe.svelte'), '<script>import "./card.css"</script><a href="/api/users/1">User</a>');
      await writeFile(join(dir, 'card.css'), 'a { color: red }');
      const ok = await publish(root);
      assert.equal(ok.manifest.name, 'probe-islands');
      for (const ref of ['../site.local.css', '../../sibling.css']) {
        await writeFile(join(dir, ref), 'a { color: blue }');
        await writeFile(join(dir, 'card.css'), '@import "' + ref + '";');
        await assert.rejects(publish(root), /Unsupported extension input/);
      }
    }
  }
});
