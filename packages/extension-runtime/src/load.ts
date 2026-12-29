import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  packageKey, parseReleasePackage, resolveRelease, type ReleasePackage, type ResolutionInput,
} from '@zveno/extension-kit';
import {
  defineModule, defineSiteConfig, needsTheme, type ModuleDefinition, type ReleaseAssets, type ReleaseModuleAssets, type SiteConfig,
} from '@zveno/module-kit';
import { checkAdminDefinition, ModuleRegistry } from '@zveno/module-kit/registry';
import type { SiteRelease } from './registry.ts';
import { readReleaseDirectory } from './volume.ts';

export type LoadedRelease = {
  site: SiteConfig;
  runtime: ReleaseAssets;
  themeDir?: string;
  ssr: ReadonlyMap<string, string>;
  assetBases: ReadonlyMap<string, string>;
};

export function releaseHost(site: SiteConfig, permissions: readonly string[]): ResolutionInput['host'] {
  return {
    core: '0.1.0', moduleKit: '0.1.0', admin: '0.1.0', ssr: '0.1.0',
    platform: process.platform, arch: process.arch, locales: site.locales, permissions,
    migrationIds: site.coreMigrations.map(step => step.id),
  };
}

export function checkReleaseApproval(pkg: ReleasePackage) {
  const { kind, entrypoints, capabilities } = pkg.manifest;
  if (kind === 'plugin') throw new Error('Plugins need an isolated runtime');
  if (capabilities.some(cap => !pkg.grants.includes(cap))) throw new Error('Missing grants for ' + packageKey(pkg));
  if (kind === 'theme' && (entrypoints.admin || entrypoints.ssr || !pkg.grants.includes('ssr'))) {
    throw new Error('Expected a standalone theme with the SSR grant');
  }
  for (const role of ['admin', 'ssr', 'islands'] as const) {
    if (entrypoints[role] && !pkg.grants.includes(role)) throw new Error('Missing grant for ' + role);
  }
}

function sameNames(actual: readonly string[], expected: readonly string[] = []) {
  return isDeepStrictEqual([...actual].sort(), [...expected].sort());
}

function checkModule(
  module: ModuleDefinition, { manifest: m }: ReleasePackage, dir: string, targetPrefixes: readonly string[] = [],
) {
  if (module.name !== m.name || module.version !== m.version) throw new Error('Module identity mismatch: ' + m.name);
  const prefixes = m.builderHost ? [...(m.publicPrefixes ?? []), ...targetPrefixes] : m.publicPrefixes;
  if (!sameNames(module.requires ?? [], Object.keys(m.dependencies).filter(k => k.startsWith('module/')).map(k => k.slice(7)))
    || !sameNames(module.publicPrefixes ?? [], prefixes)
    || !sameNames(module.permissions?.map(p => p.name) ?? [], m.permissions)
    || !sameNames(Object.keys(module.templates ?? {}), m.templates)
    || !sameNames(Object.keys(module.blocks ?? {}), m.blocks)
    || !sameNames(module.builder?.blocks?.map(p => p.name) ?? [], m.builderBlocks)
    || !isDeepStrictEqual((module.builder?.targets ?? []).map(({ name, path }) => ({ name, path })), m.builderTargets ?? [])
    || !isDeepStrictEqual(module.blockAliases, m.blockAliases)) {
    throw new Error('Module declarations differ from the signed manifest: ' + m.name);
  }
  if (!isDeepStrictEqual((module.migrations ?? []).map(({ id, path }) => ({ id, path })),
    m.migrations.map(({ id, path }) => ({ id, path: join(dir, path) })))) {
    throw new Error('Module migration mismatch: ' + m.name);
  }
  const { admin, islands, ssr } = m.entrypoints;
  if (module.admin) checkAdminDefinition(module.name, module.admin);
  if (!!admin !== !!module.admin || !!islands !== !!Object.keys(module.islands ?? {}).length) {
    throw new Error('Missing or unexpected browser bundle for ' + m.name);
  }
  function handles(kind: string, values: readonly string[]) {
    for (const handle of values) {
      const prefix = 'zveno:' + m.name + '/' + kind + '/';
      if (typeof handle !== 'string' || !handle.startsWith(prefix)
        || !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(handle.slice(prefix.length))) {
        throw new Error('Expected a prepared component for ' + m.name + '/' + kind);
      }
    }
  }
  handles('admin', module.admin?.pages.map(page => page.component) ?? []);
  handles('islands', Object.values(module.islands ?? {}));
  const templates = [...Object.values(module.templates ?? {}), ...Object.values(module.optionalTemplates ?? {})];
  const blocks = Object.values(module.blocks ?? {});
  if ((templates.length || blocks.length) && !ssr) throw new Error('Missing prepared SSR bundle for ' + m.name);
  handles('templates', templates);
  handles('blocks', blocks);
}

type Composer = (owners: readonly ModuleDefinition[]) => ModuleDefinition[];

const platformSdk = createRequire(import.meta.url).resolve('@zveno/module-kit');

export class ReleaseSdkError extends Error {
  constructor() { super('The release must resolve the host SDK. Check NODE_PATH and the release volume.'); }
}

/** A single immutable snapshot per process. No catalog, package installation or config merge. */
export async function loadRelease(
  site: SiteConfig, release: SiteRelease, root = '/data/extensions', permissions: readonly string[] = [],
): Promise<LoadedRelease> {
  const generation = z.uuid().parse(release.generation);
  if (site.modules.length) throw new Error('Registry mode requires an empty site.config.ts. Do not mix module sources.');
  const current = release.packages.map(parseReleasePackage);
  const dirs = new Map<string, string>();
  const themeFiles = new Map<string, Uint8Array>();
  let themeDir: string | undefined;
  // Verify every active artifact before the first import, including the last dependency.
  for (const item of current) {
    if (!item.enabled) continue;
    checkReleaseApproval(item);
    // The ESM loader canonicalizes the path (e.g. /var -> /private/var on macOS).
    // Check the original volume first, then compare SQL paths in that same form.
    const dir = await realpath(await readReleaseDirectory(root, item));
    if (item.manifest.kind === 'module') {
      // Bun searches adjacent node_modules before NODE_PATH. A private copy would
      // split ApiError identity even when both SDK versions are identical.
      const fromEntry = createRequire(join(dir, item.manifest.entrypoints.server!));
      let sdk: string;
      try { sdk = fromEntry.resolve('@zveno/module-kit'); }
      catch { throw new ReleaseSdkError(); }
      if (sdk !== platformSdk) throw new ReleaseSdkError();
    }
    dirs.set(item.sha256, dir);
    if (item.manifest.kind === 'theme') {
      if (themeDir) throw new Error('Only one theme can be active');
      themeDir = dir;
      themeFiles.set(item.sha256, await readFile(join(dir, 'theme.json')));
    }
  }
  const plan = resolveRelease({ current, host: releaseHost(site, permissions), themeFiles, candidates: [], changes: [] });
  const assets = new Map<string, ReleaseModuleAssets>();
  const ssr = new Map<string, string>();
  const assetBases = new Map<string, string>();
  const active = plan.packages.filter(item => item.enabled && item.manifest.kind === 'module');
  const composers = new Map<string, Composer>();
  const definitions = new Map<string, ModuleDefinition>();
  for (const item of active) {
    const { name, entrypoints, files } = item.manifest;
    const directory = dirs.get(item.sha256)!;
    const base = '/_extensions/' + generation + '/' + item.sha256 + '/';
    const entry = await import(pathToFileURL(join(directory, entrypoints.server!)).href);
    const module = defineModule(entry.default);
    checkModule(module, item, directory);
    definitions.set(name, module);
    if (entry.compose !== undefined || item.manifest.builderHost) {
      if (typeof entry.compose !== 'function') throw new Error('Invalid module composer: ' + name);
      composers.set(name, entry.compose);
    }
    assets.set(name, {
      directory, base, files: new Set(files.map(f => f.path)),
      admin: entrypoints.admin, islands: entrypoints.islands,
    });
    assetBases.set(name, base + 'assets/');
    if (entrypoints.ssr) ssr.set(name, join(directory, entrypoints.ssr));
  }
  for (const [name, compose] of composers) {
    const owners = [...definitions.values()].filter(module => module.name !== name);
    const composed = compose(owners);
    if (!sameNames(composed.map(module => module.name), [...definitions.keys()])) {
      throw new Error('Composer changed the module set: ' + name);
    }
    for (const module of composed) definitions.set(module.name, defineModule(module));
  }
  // Only the signed host gains the prefixes delegated by enabled target owners.
  const targetPrefixes = active.flatMap(({ manifest }) => (manifest.builderTargets ?? []).map(t => t.path.split('/')[1]));
  for (const item of active) {
    checkModule(definitions.get(item.manifest.name)!, item, dirs.get(item.sha256)!, targetPrefixes);
  }
  const registry = new ModuleRegistry([...definitions.values()], site.locales);
  const config = defineSiteConfig({ ...site, modules: registry.modules });
  if (needsTheme(config) && !themeDir) throw new Error('A public release requires a compatible standalone theme');
  return { site: config, runtime: { generation, modules: assets }, themeDir, ssr, assetBases };
}
