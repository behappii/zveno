import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { themeManifestSchema, themeNameSchema, themeVersionSchema } from '@zveno/theme-kit/manifest';
import type { RuntimeEnv } from '../env.ts';
import { importThemeBundle, loadTheme, type LoadedTheme } from '../theme-loader.ts';
import type { ThemeRecord } from './store.ts';

const stagingPrefix = '.bootstrap-';
const stagingName = /^\.bootstrap-[a-zA-Z0-9]{6}$/;

async function readBundle(dir: string, requireAssets: boolean) {
  if (!(await lstat(dir)).isDirectory()) throw new Error(`${dir}: нужен каталог темы`);
  const manifestPath = join(dir, 'theme.json');
  if (!(await lstat(manifestPath)).isFile()) throw new Error(`${manifestPath}: нужен файл манифеста`);
  const manifest = themeManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  if (!(await lstat(join(dir, 'server'))).isDirectory()) throw new Error('Нужен каталог server внутри темы');
  const entry = join(dir, 'server/index.js');
  if (!(await lstat(entry)).isFile()) throw new Error(`${entry}: нужна точка входа темы`);
  // Архив установленной темы может обходиться без статических файлов.
  const assets = join(dir, 'assets');
  const info = await lstat(assets).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' || requireAssets) throw error;
    return null;
  });
  if (info && !info.isDirectory()) throw new Error(`${assets}: нужен каталог ассетов`);
  return manifest;
}

export async function startupThemes(env: RuntimeEnv, useDevDefault: boolean | string = false) {
  const root = resolve(env.themesDir);
  const builtinDir = env.builtinThemeDir ? resolve(env.builtinThemeDir) : undefined;
  if (env.themePin === 'builtin') {
    // Load only the operator's trusted bundle. Never bootstrap from the writable volume.
    if (!builtinDir) throw new Error('THEME_PIN=builtin requires BUILTIN_THEME_DIR');
    const manifest = await readBundle(builtinDir, false);
    return { root, fixed: await importThemeBundle(builtinDir, manifest) };
  }
  if (useDevDefault && !env.production && builtinDir) {
    // A linked module's SSR code belongs only to the live development renderer.
    const rendererDir = typeof useDevDefault === 'string' ? useDevDefault : builtinDir;
    const manifest = await readBundle(rendererDir, true);
    if (manifest.name !== 'default') throw new Error('Expected the development Default theme.');
    const devDefault = await importThemeBundle(rendererDir, manifest);
    return { root, builtinDir, devDefault, allowCodeInstall: env.themeCodeInstall };
  }
  return { root, builtinDir, allowCodeInstall: env.themeCodeInstall };
}

export async function assertInstalledThemes(root: string, records: readonly ThemeRecord[]) {
  for (const { name, version } of records) {
    try {
      const path = join(root, themeNameSchema.parse(name), themeVersionSchema.parse(version));
      const manifest = await readBundle(path, false);
      if (manifest.name !== name || manifest.version !== version) throw new Error('манифест не соответствует записи в реестре');
    } catch (error) {
      throw new Error(`Тема ${name}@${version} в ${root} не соответствует реестру. Восстановите каталог тем из резервной копии.`, { cause: error });
    }
  }
}

export async function prepareDefaultTheme(root: string, builtinDir: string, probe: (theme: LoadedTheme) => Promise<void>) {
  await mkdir(root, { recursive: true });
  const items = (await readdir(root, { withFileTypes: true })).filter((item) =>
    !(item.name === '.gitkeep' && item.isFile()) && !(stagingName.test(item.name) && item.isDirectory()));
  const target = join(root, 'default');
  const recoveryError = `Каталог тем ${root} не пуст, а реестр пуст. Восстановите базу и каталог тем из одной резервной копии.`;
  if (items.length) {
    if (items.length !== 1 || items[0].name !== 'default' || !items[0].isDirectory()) throw new Error(recoveryError);
    try {
      const versions = await readdir(target, { withFileTypes: true });
      if (versions.length !== 1 || !versions[0].isDirectory()) throw new Error('ожидалась одна версия Default');
      const manifest = await readBundle(join(target, versions[0].name), true);
      if (manifest.name !== 'default' || manifest.version !== versions[0].name) throw new Error('манифест Default не соответствует каталогу');
      const theme = await loadTheme('default', manifest.version, root);
      await probe(theme);
      return theme.manifest;
    } catch (error) {
      throw new Error(recoveryError, { cause: error });
    }
  }

  const manifest = await readBundle(builtinDir, true);
  if (manifest.name !== 'default') throw new Error(`В BUILTIN_THEME_DIR (${builtinDir}) ожидается собранная тема default`);
  const staging = await mkdtemp(join(root, stagingPrefix));
  try {
    const stagedDefault = join(staging, 'default');
    await mkdir(stagedDefault);
    await cp(builtinDir, join(stagedDefault, manifest.version), { recursive: true, errorOnExist: true, force: false });
    const theme = await loadTheme('default', manifest.version, staging);
    await probe(theme);
    await rename(stagedDefault, target);
    return theme.manifest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
