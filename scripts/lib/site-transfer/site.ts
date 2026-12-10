import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { contentTypes, taxonomies } from '../../../cms.config.ts';
import { ModuleRegistry } from '../../../packages/module-kit/src/registry.ts';
import { siteConfig } from '../../../site.config.ts';
import { measureFile, openReadStream } from './files.ts';
import type { Manifest } from './manifest.ts';

const root = new URL('../../../', import.meta.url);

export async function inspectBuild() {
  const registry = new ModuleRegistry(siteConfig.modules);
  const migrations = [...siteConfig.coreMigrations, ...registry.modules.flatMap((module) => module.migrations ?? [])];
  const config = {
    modules: registry.modules.map(({ name, version }) => ({ name, version })),
    locales: [...siteConfig.locales],
    defaultLocale: siteConfig.defaultLocale,
  };
  const hash = createHash('sha256');
  hash.update(JSON.stringify([1, config, contentTypes, taxonomies]) + '\n');
  for (const file of ['bun.lock', 'site.config.ts', 'cms.config.ts']) {
    const { sha256 } = await measureFile(await openReadStream(fileURLToPath(new URL(file, root))));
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
