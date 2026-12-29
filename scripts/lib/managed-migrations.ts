import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations, type MigrationDatabase, type MigrationQueries } from '@zveno/db/migrate';
import {
  checkTaskNamespaces, packageKey, parseReleasePackage, type ExtensionManifest, type ReleasePackage,
} from '@zveno/extension-kit';
import {
  claimServiceTasks, lockRelease, pendingReleaseMigrations, readReleaseDirectory, recordReleaseMigrations,
} from '@zveno/extension-runtime';
import { assertSiteOwner } from '@zveno/kernel/auth/owner';
import type { ModuleBackfill, SiteContext } from '@zveno/module-kit';

type Task = Pick<ModuleBackfill, 'id' | 'version'>;
type TaskHistory = Pick<ExtensionManifest, 'kind' | 'name' | 'migrations' | 'backfills'>;
const marker = ({ id, version }: Task) => `${id}-v${version}`;

/** Read the original N2 journal without loading the signed service. */
export async function pendingServiceTasks(db: Pick<Database, 'execute'>, pkg: ReleasePackage): Promise<Task[]> {
  const { manifest } = pkg;
  const tasks = manifest.backfills ?? [];
  if (!tasks.length && !manifest.migrations.length) return [];

  // A removed package still owns its task IDs. Keep this one snapshot small:
  // old inventories, file hashes and application metadata are not needed.
  const [history] = await db.execute<{
    retained: TaskHistory[] | null; migrations: string[]; journal: string[];
    owners: Record<string, string> | null;
  }>(sql`
    SELECT (SELECT jsonb_agg(DISTINCT jsonb_build_object(
      'kind', manifest->'kind', 'name', manifest->'name',
      'migrations', manifest->'migrations', 'backfills', manifest->'backfills'))
      FROM extension_versions
      WHERE manifest ? 'backfills' OR jsonb_array_length(manifest->'migrations') > 0) AS retained,
      ARRAY(SELECT migration_id FROM extension_migrations) AS migrations,
      (SELECT jsonb_object_agg(task_id, package_key) FROM extension_task_owners) AS owners,
      ARRAY(SELECT id FROM _zveno_migrations WHERE ${tasks.length > 0}) AS journal
  `);
  checkTaskNamespaces([...(history.retained ?? []), manifest], [
    ...coreMigrations.map(step => step.id), ...history.migrations,
  ]);

  const key = packageKey(pkg);
  const owners = new Map(Object.entries(history.owners ?? {}));
  for (const { id } of manifest.migrations) {
    if (owners.has(id) || owners.has(id.replace(/-v[1-9]\d*$/, ''))) throw new Error('Conflicting task owner for ' + id);
  }
  for (const { id } of tasks) {
    if (owners.has(id) && owners.get(id) !== key) throw new Error('Conflicting task owner for ' + id);
  }
  const versions = new Map(tasks.map(task => [task.id, task.version]));
  const applied = new Set(history.journal);
  for (const entry of applied) {
    const suffix = /-v([1-9]\d*)$/.exec(entry);
    if (!suffix) continue;
    const id = entry.slice(0, suffix.index);
    const version = versions.get(id);
    if (version === undefined) continue;
    if (owners.get(id) !== key) throw new Error('Unverified task owner for ' + id);
    if (Number(suffix[1]) > version) {
      throw new Error(`Cannot downgrade backfill ${id} to v${version}. Version ${suffix[1]} is already applied.`);
    }
  }
  return tasks.filter(task => !applied.has(marker(task)));
}

type ManagedMigrations = {
  url: string;
  root: string;
  site: SiteContext;
  pkg: ReleasePackage;
  generation: string;
  owner: { siteId: string; ownerId: number; epoch: string };
  sqlApproved: boolean;
  serviceApproved: boolean;
  deployGrants?: (db: MigrationDatabase, phase: 'before' | 'after') => Promise<void>;
} & (
  | { tasks: readonly ModuleBackfill[] }
  | {
    reauthorize(tx: MigrationQueries): Promise<void>;
    loadService(directory: string): Promise<readonly ModuleBackfill[]>;
    verifyCatalog(tx: MigrationQueries): Promise<void>;
  }
);

function serviceHandlers(signed: readonly Task[], tasks: readonly ModuleBackfill[]) {
  const handlers = new Map<string, ModuleBackfill['run']>();
  // The operator does not import a service that has no work left.
  if (!Array.isArray(tasks) || (tasks.length && tasks.length !== signed.length)) {
    throw new Error('Unexpected service task list');
  }
  if (!tasks.length) return handlers;
  for (const [i, { id, version }] of signed.entries()) {
    const task = tasks[i];
    if (task?.id !== id || task.version !== version || typeof task.run !== 'function') {
      throw new Error('Service task does not match the signed manifest');
    }
    handlers.set(id, task.run.bind(task));
  }
  return handlers;
}

/** Private operator entry point. The caller verifies the exact catalog release and grants. */
export async function runManagedMigrations(input: ManagedMigrations) {
  const { url, root, generation, owner, deployGrants } = input;
  const { name, locales, defaultLocale } = input.site;
  if (!url) throw new Error('Missing migration database');
  const pkg = parseReleasePackage(input.pkg);
  if (!pkg.enabled) throw new Error('Cannot migrate a disabled package');
  const key = packageKey(pkg);
  const operator = 'reauthorize' in input ? input : undefined;
  const supplied = 'tasks' in input ? input.tasks : [];

  async function prepare(tx: MigrationQueries) {
    const [level] = await tx.execute(sql`SHOW transaction_isolation`);
    if (level.transaction_isolation !== 'read committed') throw new Error('Managed migrations require READ COMMITTED');
    await lockRelease(tx, generation);
    await assertSiteOwner(tx, owner);
    // The target may be a newer version or a first enable of an installed package.
    const [installed] = await tx.execute(sql`SELECT 1 FROM extension_packages
      WHERE generation_id = ${generation} AND package_key = ${key} FOR SHARE`);
    if (!installed) throw new Error('Package is not installed');
    const steps = await pendingReleaseMigrations(tx, pkg);
    const pending = await pendingServiceTasks(tx, pkg);
    if (steps.length && input.sqlApproved !== true) throw new Error('Missing SQL approval');
    if ((pending.length || supplied.length) && input.serviceApproved !== true) throw new Error('Missing service approval');
    return { steps, pending };
  }

  // The source installer commits each step independently. Use its reserved
  // session and schema lock, but commit this release as a single transaction.
  await runMigrations([], url, {
    backfills: [],
    async before(db) {
      // Check authorization before the source installer touches its journal.
      await db.transaction(prepare);
    },
    async after(db) {
      await db.transaction(async tx => {
        // Keep both grant phases, DDL and journal writes under the same
        // release and owner locks, with no intermediate commit.
        const { steps, pending } = await prepare(tx);
        // A waiting process can outlive a publisher grant or another
        // operator may have finished the work. Never import before this check.
        await operator?.reauthorize(tx);
        const dir = await readReleaseDirectory(root, pkg);
        const tasks = operator && pending.length ? await operator.loadService(dir) : supplied;
        const handlers = serviceHandlers(pkg.manifest.backfills ?? [], tasks);
        if (pending.length && !handlers.size) throw new Error('Missing service tasks');
        const grants: MigrationDatabase = { transaction: action => action(tx) };
        const setGrants = async (phase: 'before' | 'after') => {
          if (!deployGrants) return;
          const [scope] = await tx.execute<{ path: string }>(sql`SELECT pg_catalog.current_setting('search_path') AS path`);
          await deployGrants(grants, phase);
          // Both phases restrict the search path to pg_catalog. The operator
          // still has to recheck the session on the site schema before COMMIT.
          await tx.execute(sql`SELECT pg_catalog.set_config('search_path', ${scope.path}, true)`);
        };
        await setGrants('before');
        for (const step of steps) {
          const bytes = await readFile(join(dir, step.path), {
            flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          });
          if (createHash('sha256').update(bytes).digest('hex') !== step.sha256) throw new Error('SQL hash mismatch');
          // SPI forbids transaction control inside the migration, even in a
          // multi-statement file. Hex keeps arbitrary SQL outside the DO syntax.
          await tx.execute(sql.raw(`DO $$ BEGIN
            EXECUTE pg_catalog.convert_from(pg_catalog.decode('${bytes.toString('hex')}', 'hex'), 'UTF8');
          END $$`));
          await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES (${step.journalId})`);
        }
        await recordReleaseMigrations(tx, pkg, 'managed');
        await claimServiceTasks(tx, key, pending);
        for (const task of pending) {
          await handlers.get(task.id)!(tx, { name, locales, defaultLocale });
          await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES (${marker(task)})`);
        }
        await setGrants('after');
        await operator?.verifyCatalog(tx);
      });
    },
  });
}
