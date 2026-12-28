import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { ModuleDefinition, SiteConfig } from '../../../packages/module-kit/src/index.ts';
import { ModuleRegistry } from '../../../packages/module-kit/src/registry.ts';
import { measureFile, openReadStream } from './files.ts';
import type { Manifest } from './manifest.ts';

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));

function moduleConfig({ name, transferConfig }: ModuleDefinition) {
  if (transferConfig === undefined) return [];
  // Never silently drop functions or replace non-finite numbers with null.
  try {
    const data = JSON.parse(JSON.stringify(transferConfig));
    if (isDeepStrictEqual(transferConfig, data)) return [{ name, data }];
  } catch {
    // Keep diagnostics independent of the configuration values.
  }
  throw new Error(`Invalid transfer configuration for module ${name}.`);
}

export async function inspectBuild(site?: SiteConfig, root = projectRoot) {
  const siteConfig = site ?? (await import('../../../site.config.ts')).siteConfig;
  const { modules } = new ModuleRegistry(siteConfig.modules);
  const migrations = [...siteConfig.coreMigrations, ...modules.flatMap((module) => module.migrations ?? [])];
  const config = {
    modules: modules.map(({ name, version }) => ({ name, version })),
    locales: [...siteConfig.locales],
    defaultLocale: siteConfig.defaultLocale,
  };
  const hash = createHash('sha256');
  hash.update(JSON.stringify([1, config, siteConfig.name, modules.flatMap(moduleConfig)]) + '\n');
  // Legacy module config files still contribute to v1 when present. Read bytes only.
  const available = new Set(await readdir(root));
  const optional = ['site.locales.ts', ...modules.map(module => `${module.name}.config.ts`)];
  const files = new Set(['bun.lock', 'site.config.ts', ...optional.filter(file => available.has(file))]);
  for (const file of files) {
    const { sha256 } = await measureFile(await openReadStream(join(root, file)));
    hash.update(JSON.stringify([file, sha256]) + '\n');
  }
  for (const migration of migrations) {
    const { sha256 } = await measureFile(await openReadStream(migration.path));
    hash.update(JSON.stringify([migration.id, sha256]) + '\n');
  }
  return { metadata: { ...config, buildId: hash.digest('hex') }, migrationIds: migrations.map(({ id }) => id) };
}

export function assertMigrationJournal(actual: string[], declared: string[]) {
  const applied = new Set(actual);
  const missing = declared.filter((id) => !applied.has(id));
  if (missing.length) throw new Error(`Migration journal is missing: ${missing.join(', ')}.`);
}

export function assertCompatibleBuild(manifest: Manifest, build: Awaited<ReturnType<typeof inspectBuild>>) {
  const { buildId, modules, locales, defaultLocale } = manifest;
  if (!isDeepStrictEqual({ buildId, modules, locales, defaultLocale }, build.metadata)) {
    throw new Error('Transfer manifest is incompatible with this site build.');
  }
  assertMigrationJournal(manifest.migrations, build.migrationIds);
}
