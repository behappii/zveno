import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '@zveno/db';
import { readSiteOwner } from '@zveno/kernel/auth/owner';
import { type SiteConfig, needsTheme } from '@zveno/module-kit';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import { fingerprint } from './operator-catalog.ts';
import { checkDirectory, measureFile, openReadStream, readJson, walkFiles } from './site-transfer/files.ts';
import { themeFiles } from './site-transfer/inventory.ts';
import { assertMigrationJournal, inspectBuild } from './site-transfer/site.ts';

export type SourceInstallation = {
  db: Database;
  site: SiteConfig;
  project: string;
  themes: string;
  pinnedDir?: string;
};

const measure = async (path: string) => (await measureFile(await openReadStream(path))).sha256;

// v1 buildId covers site configuration and SQL, but not a local edit to
// module code. Include the source workspace without traversing dependencies.
async function moduleHash(root: string, name: string) {
  const dir = join(root, 'modules', name);
  await checkDirectory(dir);
  const files: [string, string][] = [];
  async function visit(prefix = '') {
    for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
      if (['.git', 'node_modules', 'dist', '.DS_Store'].includes(entry.name) || /^\.env(?:\.|$)/.test(entry.name)) continue;
      const path = prefix + entry.name;
      if (entry.isDirectory()) await visit(path + '/');
      else if (entry.isFile()) files.push([path, await measure(join(dir, path))]);
      else throw new Error('Review linked or special files in module ' + name);
    }
  }
  await visit();
  if (!files.some(([path]) => path === 'package.json')) throw new Error('Missing source package for ' + name);
  return fingerprint(files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
}

async function themeInventory(db: Database, source: SourceInstallation) {
  const files: [string, string][] = [];
  for await (const path of themeFiles(db, source.themes)) {
    files.push([path, await measure(join(source.themes, path))]);
  }
  const themes = await db.execute<{ name: string; version: string; manifest: unknown }>(
    sql`SELECT name, version, manifest FROM themes ORDER BY name`);
  let pin;
  if (source.pinnedDir) {
    await checkDirectory(source.pinnedDir);
    const manifest = themeManifestSchema.parse(await readJson(join(source.pinnedDir, 'theme.json'), 1024 * 1024));
    const { name, version } = manifest;
    const base = basename(source.pinnedDir);
    for await (const path of walkFiles(dirname(source.pinnedDir), base)) {
      files.push(['@pin/' + path.slice(base.length + 1), await measure(join(dirname(source.pinnedDir), path))]);
    }
    if (!files.some(([path]) => path === '@pin/server/index.js')) throw new Error('Missing pinned theme entry');
    pin = { name, version, contract: fingerprint(manifest) };
  }
  const [chosen] = await db.execute<{ name: string | null }>(sql`
    SELECT value ->> 'name' AS name FROM settings WHERE key='theme.active' AND locale=''
  `);
  const activeTheme = pin?.name ?? chosen?.name ?? null;
  if (needsTheme(source.site) && !activeTheme) throw new Error('Missing active theme');
  if (activeTheme && !pin && !themes.some(t => t.name === activeTheme)) throw new Error('Unknown active theme');
  const bundles = [...themes].map(t => ({
    name: t.name, version: t.version, contract: fingerprint(themeManifestSchema.parse(t.manifest)),
  }));
  if (pin) {
    const index = bundles.findIndex(t => t.name === pin.name);
    if (index >= 0) bundles[index] = pin;
    else bundles.push(pin);
  }
  return {
    activeTheme, pinnedBuiltin: !!pin, themes: bundles,
    themeHash: fingerprint({ pin, files: files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) }),
  };
}

export async function inspectSource(source: SourceInstallation) {
  const { db, site, project } = source;
  const { siteId, epoch } = await readSiteOwner(db);
  const [current] = await db.execute<{ generation: string }>(sql`SELECT generation_id AS generation FROM extension_active`);
  const journal = (await db.execute<{ id: string }>(sql`SELECT id FROM _zveno_migrations ORDER BY id`)).map(r => r.id);
  const { metadata, migrationIds } = await inspectBuild(site, project);
  assertMigrationJournal(journal, migrationIds);
  const modules = await Promise.all(metadata.modules.map(async ({ name, version }) => {
    const module = site.modules.find(m => m.name === name)!;
    const steps = await Promise.all((module.migrations ?? []).map(async ({ id, path }) => ({ id, sha256: await measure(path) })));
    return { name, version, steps, sha256: await moduleHash(project, name) };
  }));
  const themes = await themeInventory(db, source);
  const state = await db.execute(sql`SELECT key, locale, value FROM settings
    WHERE key LIKE 'theme.%' ORDER BY key, locale`);
  // Config values, including SVG object keys and custom settings, stay local.
  const sourceHash = fingerprint({
    buildId: metadata.buildId, modules, themes: themes.themeHash, pinnedBuiltin: themes.pinnedBuiltin,
  });
  const stateHash = fingerprint({ siteId, epoch, state, journal });
  return { siteId, generation: current?.generation ?? null, sourceHash, buildId: metadata.buildId,
    stateHash, modules, journal, ...themes };
}
