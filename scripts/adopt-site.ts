import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { createDb, type Database } from '@zveno/db';
import { packageKey, resolveRelease } from '@zveno/extension-kit';
import {
  claimServiceTasks, createReleaseRegistry, recordReleaseMigrations, releaseHost, readReleaseDirectory,
} from '@zveno/extension-runtime';
import { kernelPermissions } from '@zveno/kernel';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import { siteMigrationPlan } from './migrate.ts';
import { inspectSource, type SourceInstallation } from './lib/adoption-source.ts';
import { registerStorage } from './lib/extension-storage.ts';
import {
  checkSavedDependencies, digest, fingerprint, inspectCandidate, readOperatorCatalog, stageCandidate, type OperatorCandidate,
} from './lib/operator-catalog.ts';
import { assertSeparatePaths, checkDirectory, readJson } from './lib/site-transfer/files.ts';

export { inspectSource };
const reviewed = z.strictObject({
  formatVersion: z.literal(1),
  sources: z.array(z.strictObject({ sourceHash: digest, packages: z.array(digest).max(128) })).max(4096),
});

class AdoptionError extends Error {}

async function prepare(source: SourceInstallation, dir: string) {
  const inventory = await inspectSource(source);
  const catalog = await readOperatorCatalog(dir);
  const approvals = reviewed.parse(await readJson(join(dir, 'adoption.json'), 4 * 1024 * 1024));
  const matches = approvals.sources.filter(item => item.sourceHash === inventory.sourceHash);
  if (matches.length !== 1) throw new AdoptionError('Unrecognized source or ambiguous mapping. Review source files, themes and SQL.');
  const candidates = new Map<string, OperatorCandidate>();
  const themeFiles = new Map<string, Uint8Array>();
  for (const sha of matches[0].packages) {
    const candidate = await inspectCandidate(catalog, sha);
    if (candidates.has(candidate.key)) throw new AdoptionError('Duplicate package in adoption plan.');
    candidates.set(candidate.key, candidate);
    if (candidate.theme) themeFiles.set(sha, candidate.theme);
  }
  const packages = [];
  for (const { name, steps } of inventory.modules) {
    const candidate = candidates.get('module/' + name);
    if (!candidate) throw new AdoptionError('Missing source module in adoption plan.');
    const { entry } = candidate;
    const sqlFiles = new Map(entry.manifest.files.map(f => [f.path, f.sha256]));
    if (!isDeepStrictEqual(steps, entry.manifest.migrations.map(({ id, path }) => ({ id, sha256: sqlFiles.get(path) })))) {
      throw new AdoptionError('SQL history differs from the approved release.');
    }
    const tasks = source.site.modules.find(mod => mod.name === name)?.maintenance?.backfills ?? [];
    const signed = entry.manifest.backfills;
    if (signed && !isDeepStrictEqual(signed, tasks.map(({ id, version }) => ({ id, version })))) {
      throw new AdoptionError('Source service tasks differ from the approved release.');
    }
    packages.push(entry);
  }
  for (const { name, version, contract } of inventory.themes) {
    const candidate = candidates.get('theme/' + name);
    if (!candidate || candidate.entry.manifest.version !== version) {
      throw new AdoptionError('Missing compatible theme. Keep the original site until the publisher supplies a matching release.');
    }
    const json = new TextDecoder('utf-8', { fatal: true }).decode(candidate.theme);
    if (fingerprint(themeManifestSchema.parse(JSON.parse(json))) !== contract) {
      throw new AdoptionError('Theme contract differs from the original settings or templates.');
    }
    packages.push({ ...candidate.entry, enabled: inventory.activeTheme === name });
  }
  if (packages.length !== candidates.size) throw new AdoptionError('The adoption plan contains unrelated packages.');
  const { migrations, backfills } = siteMigrationPlan(source.site);
  const ids = new Set(migrations.map(m => m.id));
  if (backfills.some(task => !inventory.journal.includes(task.id + '-v' + task.version))) {
    throw new AdoptionError('Missing or ambiguous source backfills. Run source migrations before adoption.');
  }
  for (const id of inventory.journal) {
    if (ids.has(id)) continue;
    const marker = /^(.*)-v([1-9]\d*)$/.exec(id);
    if (!marker || !backfills.some(task => task.id === marker[1] && task.version >= Number(marker[2]))) {
      throw new AdoptionError('Unmapped journal entry. Review disabled modules and historical backfills.');
    }
  }
  checkSavedDependencies(packages);
  const host = releaseHost(source.site, kernelPermissions.map(p => p.name));
  const plan = resolveRelease({ current: packages, candidates: [], changes: [], host, themeFiles });
  const targets = plan.packages.map(pkg => ({
    key: packageKey(pkg), version: pkg.manifest.version, publisher: pkg.manifest.publisher,
    sha256: pkg.sha256, grants: pkg.grants, enabled: pkg.enabled,
  }));
  const { siteId, sourceHash, stateHash, pinnedBuiltin, activeTheme } = inventory;
  const serviceTasks = source.site.modules.flatMap(mod => (mod.maintenance?.backfills ?? [])
    .map(({ id, version }) => ({ key: 'module/' + mod.name, id, version })));
  const report = {
    digest: fingerprint({ siteId, sourceHash, stateHash, targets, serviceTasks, policies: [...candidates.values()].map(c => c.policy) }),
    siteId, sourceHash, pinnedBuiltin, activeTheme, packages: targets, serviceTasks,
  };
  return { inventory, catalog, candidates, packages: plan.packages, report };
}

async function checked(source: SourceInstallation, dir: string) {
  return source.db.transaction(tx => prepare({ ...source, db: tx as unknown as Database }, dir),
    { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function previewAdoption(source: SourceInstallation, dir: string) {
  return (await checked(source, dir)).report;
}

export async function adoptSite(source: SourceInstallation, options: {
  dir: string; root: string; confirm: string; backup: () => Promise<string>;
}) {
  const { dir, root, confirm, backup } = options;
  const first = await checked(source, dir);
  if (first.report.digest !== confirm) throw new AdoptionError('Adoption confirmation no longer matches.');
  const { generation, sourceHash, pinnedBuiltin } = first.inventory;
  if (generation) {
    const [existing] = await source.db.execute(sql`SELECT 1 FROM extension_adoptions
      WHERE generation_id = ${generation} AND plan_digest = ${confirm}`);
    if (!existing) throw new AdoptionError('Another generation is already active.');
    for (const pkg of first.packages) await readReleaseDirectory(root, pkg);
    return { generation, changed: false };
  }
  const backupRef = digest.parse(await backup());
  for (const pkg of first.packages) await stageCandidate(first.catalog, pkg.sha256, root);
  const registry = createReleaseRegistry(source.db, root);
  const accepted = await registry.acceptRelease(first.packages, { actorId: 'operator', expectedGeneration: null },
    async (tx, generationId) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('zveno:migrations:' || current_schema(), 0))`);
      await tx.execute(sql`LOCK TABLE _zveno_migrations, extension_site, settings, themes IN SHARE MODE`);
      const again = await prepare({ ...source, db: tx as unknown as Database }, dir);
      if (again.report.digest !== confirm) throw new AdoptionError('Source, approval or site changed during adoption.');
      for (const pkg of first.packages) {
        await recordReleaseMigrations(tx, pkg, 'legacy');
        await registerStorage(tx, first.candidates.get(packageKey(pkg))!);
      }
      for (const task of again.report.serviceTasks) await claimServiceTasks(tx, task.key, [task]);
      await tx.execute(sql`INSERT INTO extension_adoptions (generation_id, source_hash, plan_digest, backup_ref, pinned_builtin)
        VALUES (${generationId}, ${sourceHash}, ${confirm}, ${backupRef}, ${pinnedBuiltin})`);
    });
  return { generation: accepted, changed: true };
}

export async function adoptionCommand(args: readonly string[]) {
  const [action, catalog, flag, confirm, backupFlag, backupPath] = args;
  const preview = action === '--check' && args.length === 2;
  const inspect = action === '--inspect' && args.length === 1;
  const apply = action === '--apply' && args.length === 6 && flag === '--confirm' && backupFlag === '--backup'
    && digest.safeParse(confirm).success && !!backupPath;
  if (!inspect && (!catalog || (!preview && !apply))) throw new Error('Invalid adoption arguments.');
  if (!process.env.DATABASE_URL) throw new Error('Specify DATABASE_URL for an operator connection.');
  try {
    const env = readRuntimeEnv();
    const { siteConfig } = await import('../site.config.ts');
    const { db, close } = createDb(env.databaseUrl);
    try {
      const source = {
        db, site: siteConfig, project: resolve(import.meta.dirname, '..'), themes: resolve(env.themesDir),
        pinnedDir: env.themePin && env.builtinThemeDir ? resolve(env.builtinThemeDir) : undefined,
      };
      if (inspect) return await inspectSource(source);
      const dir = resolve(catalog);
      if (preview) return await previewAdoption(source, dir);
      const root = resolve(process.env.EXTENSIONS_DIR || '/data/extensions');
      const staging = join(dirname(root), 'staging');
      const paths = [root, staging, dir, resolve(backupPath), source.themes];
      if (env.builtinThemeDir) paths.push(resolve(env.builtinThemeDir));
      if (env.storage.kind === 'disk') paths.push(resolve(env.storage.uploadsDir));
      try {
        assertSeparatePaths(paths.map(path => path.normalize('NFC').toLowerCase()));
      } catch {
        throw new AdoptionError('Use separate paths for backup, catalog, releases, staging and site files.');
      }
      await checkDirectory(root, true);
      await checkDirectory(staging, true);
      return await adoptSite(source, { root, dir, confirm, backup: async () => {
        const { exportSite } = await import('./site-transfer.ts');
        const { readManifest, verifyBundle } = await import('./lib/site-transfer/manifest.ts');
        await exportSite(backupPath, { quiet: true });
        const manifest = await readManifest(resolve(backupPath));
        await verifyBundle(resolve(backupPath), manifest);
        return fingerprint(manifest);
      } });
    } finally { await close(); }
  } catch (error) {
    if (error instanceof AdoptionError) throw error;
    throw new Error('Adoption failed. Verify the source deployment, database, storage, backup and approved packages.');
  }
}
