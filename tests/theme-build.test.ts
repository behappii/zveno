import plainManifest from '../packages/theme-plain/theme.json' with { type: 'json' };
import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { extractThemeArchive } from '../packages/kernel/src/themes/archive.ts';
import { createSite } from '../scripts/create-site.ts';

async function checkWorkspace(t: TestContext, themesDir = 'themes') {
  const root = await mkdtemp(join(tmpdir(), 'zveno-check-themes-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const site = join(root, 'site');
  await createSite(site);
  await symlink(resolve('node_modules'), join(site, 'node_modules'));

  // Run the real check chain while isolating its theme steps from unrelated checks.
  const packagePath = join(site, 'package.json');
  const pkg = JSON.parse(await readFile(packagePath, 'utf8'));
  for (const script of ['typecheck', 'lint', 'svelte:check', 'admin:build', 'islands:build', 'test']) {
    pkg.scripts[script] = 'bun -e "void 0"';
  }
  await writeFile(packagePath, JSON.stringify(pkg));
  const installed = join(site, themesDir, `default/${defaultManifest.version}`);
  await mkdir(installed, { recursive: true });
  await writeFile(join(installed, 'installed.txt'), 'custom installed theme');
  return { site, installed };
}

function runCheck(site: string, themesDir = '') {
  const result = spawnSync(process.execPath, ['--no-env-file', 'run', 'check'], {
    cwd: site, env: { ...process.env, THEMES_DIR: themesDir }, encoding: 'utf8', timeout: 20_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

async function assertThemesUntouched(site: string, installed: string) {
  assert.deepEqual((await readdir(join(site, 'themes'))).sort(), ['.gitkeep', 'default']);
  assert.deepEqual(await readdir(installed), ['installed.txt']);
  assert.equal(await readFile(join(installed, 'installed.txt'), 'utf8'), 'custom installed theme');
}

test('check builds and verifies both themes without touching installed themes', async (t) => {
  const { site, installed } = await checkWorkspace(t);
  await writeFile(join(site, 'site.locales.ts'), "export const defaultLocale = 'en'; export const locales = ['en'];");
  const page = join(site, 'packages/theme-default/templates/cms/page.svelte');
  await writeFile(page, (await readFile(page, 'utf8')).replace('export let props: TemplateProps;', `
    export let props: TemplateProps;
    if (props.locale !== 'en' || props.site.defaultLocale !== 'en' || props.entry?.locale !== 'en') {
      throw new Error('page checks must use the configured locale');
    }`));
  const result = runCheck(site);
  assert.equal(result.status, 0, result.output);
  await assertThemesUntouched(site, installed);
  assert.ok(result.output.includes(`Theme check passed for default@${defaultManifest.version}.`));
  assert.ok(result.output.includes(`Theme check passed for plain@${plainManifest.version}.`));
  for (const theme of [`default-${defaultManifest.version}`, `plain-${plainManifest.version}`]) {
    await access(join(site, 'dist', `${theme}.zip`));
  }
});

test('theme:check probes every required template with samples from the configured module', async (t) => {
  const { site, installed } = await checkWorkspace(t);
  await writeFile(join(site, 'packages/theme-default/templates/cms/post.svelte'),
    '<script>throw new Error("incompatible post template");</script>');
  const result = runCheck(site);
  assert.notEqual(result.status, 0, 'a page-only check would miss the broken post template');
  assert.match(result.output, /incompatible post template/);
  await assertThemesUntouched(site, installed);
});

test('check leaves installed themes untouched when the second build fails', async (t) => {
  const { site, installed } = await checkWorkspace(t);
  await rm(join(site, 'packages/theme-plain/src/server.ts'));
  const result = runCheck(site);
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /theme-plain\/src\/server\.ts/);
  await access(join(site, `dist/default-${defaultManifest.version}.zip`));
  await assertThemesUntouched(site, installed);
});

test('check refuses to build when THEMES_DIR points to the distribution themes', async (t) => {
  const { site, installed } = await checkWorkspace(t, 'dist/themes');
  const result = runCheck(site, 'dist/themes');
  assert.deepEqual(await readdir(installed), ['installed.txt']);
  assert.equal(await readFile(join(installed, 'installed.txt'), 'utf8'), 'custom installed theme');
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /overlaps installed themes/);
  await assert.rejects(access(join(site, `dist/default-${defaultManifest.version}.zip`)), { code: 'ENOENT' });
});

test('check refuses to build when a theme server output is symlinked into installed themes', async (t) => {
  const { site, installed } = await checkWorkspace(t);
  const plain = join(site, `dist/themes/plain/${plainManifest.version}`);
  await mkdir(plain, { recursive: true });
  await symlink(installed, join(plain, 'server'));
  const result = runCheck(site);
  await assertThemesUntouched(site, installed);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /overlaps installed themes/);
  await assert.rejects(access(join(site, `dist/default-${defaultManifest.version}.zip`)), { code: 'ENOENT' });
});

test('default build in dist retains the source manifest and packages the renderer', async () => {
  const source = await readFile('packages/theme-default/theme.json', 'utf8');
  assert.deepEqual(JSON.parse(await readFile(`dist/themes/default/${defaultManifest.version}/theme.json`, 'utf8')), JSON.parse(source));
  const root = await mkdtemp(join(tmpdir(), 'zveno-build-'));
  try {
    const manifest = await extractThemeArchive(await readFile(`dist/default-${defaultManifest.version}.zip`), join(root, 'unpacked'));
    assert.equal(manifest.name, 'default');
    assert.equal(await readFile(join(root, 'unpacked/server/index.js'), 'utf8'), await readFile(`dist/themes/default/${defaultManifest.version}/server/index.js`, 'utf8'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('blocks outside the manifest are not bundled in the registry', async () => {
  const { themeViteConfig } = await import('../packages/theme-kit/src/build.ts');
  const config = themeViteConfig({ packageDir: '/tmp/theme', outDir: '/tmp/theme-out', modules: [
    { name: 'example', blocks: { hero: '/tmp/Hero.svelte', cta: '/tmp/Cta.svelte' } },
  ], blocks: ['hero'] });
  const plugin = config.plugins?.[0] as { load(id: string): string };
  const registry = plugin.load('\0virtual:zveno-registry');
  assert.ok(registry.includes('/tmp/Hero.svelte'));
  assert.ok(!registry.includes('/tmp/Cta.svelte'));
});
