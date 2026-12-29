import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { resolveInside } from './static.ts';
import type { PublicServices } from '@zveno/module-kit';
import type { ThemeManifest } from '@zveno/theme-kit';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import type { ThemeRenderer } from '@zveno/theme-kit';

const identifier = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type LoadedTheme = PublicServices & {
  name: string;
  version: string;
  manifest: ThemeManifest;
  assetsDir: string;
  ssrFiles?: readonly string[];
  runtimeDir?: string;
  render: ThemeRenderer;
};

function assertIdentifier(value: string, label: string) {
  if (!identifier.test(value)) throw new Error(`Invalid theme ${label}: ${value}`);
}

export async function loadTheme(
  name = 'default',
  version?: string,
  root = resolve(process.cwd(), 'themes'),
  cacheKey?: string,
  beforeImport?: () => Promise<void>,
): Promise<LoadedTheme> {
  assertIdentifier(name, 'name');
  if (version === undefined) {
    const versions = (await readdir(resolve(root, name), { withFileTypes: true })).filter(item => item.isDirectory());
    if (versions.length !== 1) throw new Error(`Укажите версию темы ${name}. Найдено каталогов версий: ${versions.length}.`);
    version = versions[0].name;
  }
  assertIdentifier(version, 'version');

  const themeDir = resolve(root, name, version);
  const manifest = themeManifestSchema.parse(JSON.parse(
    await readFile(resolve(themeDir, 'theme.json'), 'utf8'),
  ) as unknown);
  if (manifest.name !== name || manifest.version !== version) {
    throw new Error(`Invalid theme manifest for ${name}@${version}`);
  }

  const runtimeDir = cacheKey ? resolve(root, '.runtime', createHash('sha256').update(cacheKey).digest('hex')) : undefined;
  if (runtimeDir) {
    await mkdir(resolve(root, '.runtime'), { recursive: true });
    await cp(themeDir, runtimeDir, { recursive: true, errorOnExist: true, force: false });
  }
  return importThemeBundle(themeDir, manifest, runtimeDir, beforeImport);
}

export async function importThemeBundle(
  themeDir: string, manifest: ThemeManifest, runtimeDir?: string, beforeImport?: () => Promise<void>,
): Promise<LoadedTheme> {
  const { name, version } = manifest;
  const entry = resolve(runtimeDir ?? themeDir, 'server/index.js');
  let imported;
  try {
    if (beforeImport) await beforeImport();
    imported = await import(`${pathToFileURL(entry).href}?version=${version}`);
  } catch (error) {
    if (runtimeDir) await rm(runtimeDir, { recursive: true, force: true });
    throw error;
  }
  if (typeof imported.render !== 'function') {
    if (runtimeDir) await rm(runtimeDir, { recursive: true, force: true });
    throw new Error(`Theme ${name}@${version} must export render()`);
  }

  const assetBase = `/themes/${name}/${version}/assets`;
  const services: LoadedTheme = {
    name,
    version,
    manifest,
    archiveMode: manifest.archiveMode,
    runtimeDir,
    assetsDir: resolve(themeDir, 'assets'),
    assetBase,
    supports: (template) => manifest.templates.includes(template),
    render: imported.render,
  };
  return services;
}

export function themeFilePath(theme: LoadedTheme, requestedPath: string): string | null {
  return resolveInside(theme.assetsDir, requestedPath);
}

export { fileURLToPath };
