import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import { packageKey, resolveRelease, type ReleasePackage } from '@zveno/extension-kit';
import {
  createReleaseRegistry, lockRelease, pendingReleaseMigrations, previewDataPurge, purgeData, readReleaseDirectory,
  releaseHost, retireReleaseFiles, type ReleaseTransaction,
} from '@zveno/extension-runtime';
import { kernelPermissions } from '@zveno/kernel';
import { assertSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
import { releaseMedia } from '@zveno/kernel/media/retained';
import type { SiteConfig } from '@zveno/module-kit';
import { pendingServiceTasks } from './managed-migrations.ts';
import { preflightStorage, reactivateStorage, retainStorage } from './extension-storage.ts';
import { checkSavedDependencies, digest, fingerprint, inspectCandidate, readOperatorCatalog, stageCandidate, type OperatorCandidate } from './operator-catalog.ts';

const packageId = z.string().regex(/^(?:module|theme|plugin)\/[a-z][a-z0-9-]{0,63}$/);
export const releaseChange = z.union([
  z.strictObject({ action: z.enum(['install', 'update']), key: packageId, sha256: digest }),
  z.strictObject({ action: z.enum(['enable', 'disable', 'remove', 'purge']), key: packageId }),
]);

export type ReleaseChange = z.infer<typeof releaseChange>;
export type ChangeContext = { db: Database; site: SiteConfig; dir: string; root: string };

function selectTarget(current: readonly ReleasePackage[], request: ReleaseChange, candidate?: OperatorCandidate) {
  const { key, action } = request;
  const previous = current.find(pkg => packageKey(pkg) === key);
  if (action === 'install') {
    if (previous) throw new Error('Already installed. Select update instead.');
    // Installation only puts bytes on disk. No import, grants, SQL, routes or background work.
    return [...current, { ...candidate!.entry, enabled: false, grants: [] }];
  }
  if (!previous) throw new Error('Package is not installed');
  if (action === 'remove') {
    if (previous.enabled) throw new Error('Disable before removing files');
    return current.filter(pkg => pkg !== previous);
  }
  if (action === 'update') {
    if (previous.manifest.publisher !== candidate!.entry.manifest.publisher) throw new Error('Publisher change requires operator approval');
    if (previous.manifest.version === candidate!.entry.manifest.version) throw new Error('Expected a different version');
    if (!previous.enabled) throw new Error('Enable this release before requesting an update');
  } else if (previous.enabled === (action === 'enable')) {
    throw new Error('Package already in requested state');
  }
  return current.map(pkg => {
    if (pkg === previous) return action === 'disable' ? { ...pkg, enabled: false } : candidate!.entry;
    // A site can have only one active theme. The change to the old theme is
    // part of the confirmed package list. It keeps its settings and files.
    if (action === 'enable' && previous.manifest.kind === 'theme' && pkg.manifest.kind === 'theme') {
      return { ...pkg, enabled: false };
    }
    return pkg;
  });
}

function dependentsOf(current: readonly ReleasePackage[], key: string, includeDisabled: boolean) {
  return current.filter(pkg => (includeDisabled || pkg.enabled) && Object.hasOwn(pkg.manifest.dependencies, key)).map(packageKey);
}

function summary(pkg: ReleasePackage) {
  return { key: packageKey(pkg), version: pkg.manifest.version, publisher: pkg.manifest.publisher,
    sha256: pkg.sha256, source: pkg.source, enabled: pkg.enabled, grants: pkg.grants };
}

/** Resolve one exact operator-approved action. This layer never executes a package. */
export async function planReleaseChange(ctx: ChangeContext, input: ReleaseChange) {
  const { db, site, dir, root } = ctx;
  const request = releaseChange.parse(input);
  const { action, key } = request;
  const identity = await readSiteOwner(db);
  if (!identity.ownerId) throw new Error('Assign the site owner first');
  const owner = { ...identity, ownerId: identity.ownerId };
  const { generation, packages: current } = await createReleaseRegistry(db, root).readActiveRelease();
  if (!generation) throw new Error('No accepted release');
  const previous = current.find(pkg => packageKey(pkg) === key);
  const dependents = dependentsOf(current, key, action !== 'disable');
  if (['remove', 'disable', 'purge'].includes(action) && dependents.length) {
    throw new Error('Required by ' + dependents.join(', '));
  }
  const purge = action === 'purge' ? await db.transaction(tx => previewDataPurge(tx, key),
    { isolationLevel: 'repeatable read', accessMode: 'read only' }) : undefined;
  const candidates = new Map<string, OperatorCandidate>();
  const themeFiles = new Map<string, Uint8Array>();
  let packages = [...current];
  const pending = [];
  const tasks = [];
  if (!purge) {
    const catalog = await readOperatorCatalog(dir);
    async function approve(sha256: string) {
      const match = candidates.get(sha256) ?? await inspectCandidate(catalog, sha256);
      candidates.set(sha256, match);
      if (match.theme) themeFiles.set(sha256, match.theme);
      return match;
    }
    const selected = 'sha256' in request ? await approve(request.sha256)
      : action === 'enable' && previous ? await approve(previous.sha256) : undefined;
    if (selected && selected.key !== key) throw new Error('Unexpected package identity');
    if (selected) {
      await preflightStorage(db, selected);
      // A removed version still owns its identity. Refuse collisions before
      // staging can occupy the immutable directory needed by the genuine ZIP.
      const [used] = await db.execute(sql`SELECT sha256 FROM extension_versions
        WHERE package_key = ${key} AND version = ${selected.entry.manifest.version}`);
      if (used && used.sha256 !== selected.entry.sha256) throw new Error('A different artifact already owns this version');
      const [known] = await db.execute(sql`SELECT publisher FROM extension_publishers WHERE package_key = ${key}`);
      if (known && known.publisher !== selected.entry.manifest.publisher) throw new Error('Publisher change requires operator approval');
    }
    const target = selectTarget(current, request, selected);
    checkSavedDependencies(target);
    if (target.some(pkg => pkg.enabled && pkg.manifest.kind === 'module' && pkg.manifest.capabilities.includes('public.routes'))
      && !target.some(pkg => pkg.enabled && pkg.manifest.kind === 'theme')) {
      throw new Error('A public release requires an active theme');
    }
    const [pin] = await db.execute(sql`SELECT pinned_builtin FROM extension_adoptions`);
    if (pin?.pinned_builtin && previous?.manifest.kind === 'theme' && action !== 'remove') {
      throw new Error('Pinned builtin theme requires operator intervention');
    }
    for (const pkg of target) {
      if (!pkg.enabled) continue;
      const verified = await approve(pkg.sha256);
      if (!isDeepStrictEqual(pkg.manifest, verified.entry.manifest) || !isDeepStrictEqual(pkg.grants, verified.entry.grants)) {
        throw new Error('Package or approved grants changed for ' + packageKey(pkg));
      }
      const steps = await pendingReleaseMigrations(db, pkg);
      if (steps.length) {
        if (pkg !== selected?.entry || !verified.policy.sql) throw new Error('Missing SQL approval for ' + packageKey(pkg));
        pending.push(...steps.map(step => ({ ...step, key: verified.key })));
      }
      const jobs = await pendingServiceTasks(db, pkg);
      if (jobs.length) {
        if (pkg !== selected?.entry || !verified.policy.service) throw new Error('Missing service approval for ' + packageKey(pkg));
        tasks.push(...jobs.map(job => ({ ...job, key: verified.key })));
      }
    }
    // Reject incompatible retained migrations even on a disabled reinstallation.
    if (action === 'install') {
      await pendingReleaseMigrations(db, selected!.entry);
      await pendingServiceTasks(db, selected!.entry);
    }
    const resolved = resolveRelease({
      current: target, candidates: [], changes: [], themeFiles, host: releaseHost(site, kernelPermissions.map(p => p.name)),
    });
    packages = action === 'remove' ? target : resolved.packages;
    for (const item of current) await readReleaseDirectory(root, item);
  }
  const details = {
    request, generation, owner, dependents, purge, packages: packages.map(summary),
    site: { name: site.name, defaultLocale: site.defaultLocale, host: releaseHost(site, kernelPermissions.map(p => p.name)) },
    approvals: [...candidates.values()].map(item => item.policy),
  };
  // Finishing a migration changes the outstanding work but must not change
  // the approved code, dependencies, grants, application context or owner.
  const compositionDigest = fingerprint(details);
  const digest = fingerprint({ compositionDigest, pending, tasks });
  return { ...details, pending, tasks, digest, compositionDigest, packages, candidates, current };
}

export type Prepared = Awaited<ReturnType<typeof planReleaseChange>>;

async function audit(tx: ReleaseTransaction, plan: Prepared, backupRef: string, target: string) {
  const { key, action } = plan.request;
  await tx.execute(sql`INSERT INTO extension_operations
    (stage, actor_id, previous_generation, target_generation, plan_digest, backup_ref, result)
    VALUES (${action === 'purge' ? 'purged' : 'changed'}, ${String(plan.owner.ownerId)}, ${plan.generation},
      ${target}, ${plan.digest}, ${backupRef}, ${JSON.stringify({ key, action, tables: plan.purge?.tables })}::jsonb)`);
}

async function commitPurge(ctx: ChangeContext, plan: Prepared, backupRef: string) {
  const { generation, owner, request: { key } } = plan;
  await ctx.db.transaction(async tx => {
    await lockRelease(tx, generation);
    await assertSiteOwner(tx, owner);
    // Deleting rows with document guards still in place is forbidden. A failed
    // inventory or a live nonce rolls this operation back, including every guard.
    await releaseMedia(tx, key);
    await purgeData(tx, key, {
      ownerId: owner.ownerId, expectedEpoch: owner.epoch, confirmation: plan.purge!.confirmation, backupRef,
    });
    await audit(tx, plan, backupRef, generation);
  }, { isolationLevel: 'read committed' });
  return generation;
}

/** Called only by the operator with traffic, writers and jobs stopped. */
export async function applyReleaseChange(ctx: ChangeContext, input: ReleaseChange, options: {
  confirm: string; backup: () => Promise<string>;
}) {
  const first = await planReleaseChange(ctx, input);
  if (first.digest !== options.confirm) throw new Error('Release confirmation no longer matches');
  if (first.pending.length || first.tasks.length) throw new Error('Pending migrations require a managed update');
  const backupRef = digest.parse(await options.backup());
  const plan = await planReleaseChange(ctx, input);
  if (plan.digest !== first.digest) throw new Error('Release confirmation changed during backup');
  if (plan.purge) return commitPurge(ctx, plan, backupRef);
  const { request, generation, owner, packages, current } = plan;
  if ('sha256' in request) await stageCandidate(await readOperatorCatalog(ctx.dir), request.sha256, ctx.root);
  const registry = createReleaseRegistry(ctx.db, ctx.root);
  const accepted = await registry.acceptRelease(packages, { actorId: String(owner.ownerId), expectedGeneration: generation },
    async (tx, target) => {
      await assertSiteOwner(tx, owner);
      for (const pkg of current) {
        if (pkg.enabled && !packages.some(next => next.enabled && packageKey(next) === packageKey(pkg))) {
          await retainStorage(tx, pkg);
        }
      }
      for (const pkg of packages) {
        if (!pkg.enabled) continue;
        if ((await pendingReleaseMigrations(tx, pkg)).length || (await pendingServiceTasks(tx, pkg)).length) {
          throw new Error('Schema is not ready');
        }
        if (packageKey(pkg) === request.key) await reactivateStorage(tx, plan.candidates.get(pkg.sha256)!);
      }
      await audit(tx, plan, backupRef, target);
    });
  if (request.action === 'remove') await retireReleaseFiles(ctx.db, ctx.root, accepted, request.key);
  return accepted;
}
