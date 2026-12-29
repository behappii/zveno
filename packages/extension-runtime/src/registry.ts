import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  extensionActive, extensionGenerations, extensionOperations, extensionPackages, extensionPublishers,
  extensionVersions, type Database,
} from '@zveno/db';
import { packageKey, parseReleasePackage, type ReleasePackage } from '@zveno/extension-kit';
import type { ModuleDefinition } from '@zveno/module-kit';
import { pendingUpdate } from './operation-log.ts';
import { checkReleaseBarrier, readReleaseDirectory } from './volume.ts';

export type SiteRelease = {
  /** null identifies a legacy site. An accepted Empty site has its own generation. */
  readonly generation: string | null;
  readonly packages: readonly ReleasePackage[];
};

const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
const acceptance = z.strictObject({
  expectedGeneration: z.uuid().nullable(),
  actorId: label,
  publisherChanges: z.record(z.string(), z.strictObject({ from: label, to: label })).optional(),
});
export type ReleaseAcceptance = z.infer<typeof acceptance>;
type Reader = Pick<Database, 'select'>;
export type ReleaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// A single SELECT also pins the position of each package during a concurrent switch.
// The caller keeps this snapshot for the lifetime of the serving process.
export async function snapshot(db: Reader, id?: string, previousOf?: string): Promise<SiteRelease> {
  const selected = previousOf
    ? db.select({ id: extensionActive.previousGeneration }).from(extensionActive).where(eq(extensionActive.generationId, previousOf))
    : db.select({ id: extensionActive.generationId }).from(extensionActive);
  const rows = await db.select({
    generation: extensionGenerations.id, pkg: extensionPackages, artifact: extensionVersions,
  }).from(extensionGenerations)
    .leftJoin(extensionPackages, eq(extensionPackages.generationId, extensionGenerations.id))
    .leftJoin(extensionVersions, and(eq(extensionPackages.packageKey, extensionVersions.packageKey),
      eq(extensionPackages.version, extensionVersions.version)))
    .where(eq(extensionGenerations.id, id ?? selected))
    .orderBy(extensionPackages.position);
  if (id !== undefined && !rows.length) throw new Error('Unknown release generation');
  const packages: ReleasePackage[] = [];
  for (const { pkg, artifact } of rows) {
    if (!pkg) continue;
    if (!artifact || pkg.position !== packages.length) throw new Error('Incomplete release generation');
    const entry = parseReleasePackage({ ...pkg, ...artifact });
    if (packageKey(entry) !== pkg.packageKey || entry.manifest.version !== pkg.version
      || entry.manifest.publisher !== artifact.publisher) throw new Error('Inconsistent package identity');
    packages.push(entry);
  }
  return freeze({ generation: rows[0]?.generation ?? null, packages });
}

export async function lockActiveRelease(tx: Pick<ReleaseTransaction, 'execute' | 'select'>) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('zveno:extensions:' || current_schema(), 0))`);
  const [active] = await tx.select().from(extensionActive);
  return active?.generationId ?? null;
}

export async function lockRelease(tx: Pick<ReleaseTransaction, 'execute' | 'select'>, expected: string | null) {
  if (await lockActiveRelease(tx) !== expected) throw new Error('The active generation changed');
}

async function register(tx: ReleaseTransaction, pkg: ReleasePackage, change?: { from: string; to: string }) {
  const key = packageKey(pkg);
  const { publisher, version } = pkg.manifest;
  const [known] = await tx.select().from(extensionVersions)
    .where(and(eq(extensionVersions.packageKey, key), eq(extensionVersions.version, version)));
  if (known && (known.sha256 !== pkg.sha256 || known.publisher !== publisher
    || !isDeepStrictEqual(known.manifest, pkg.manifest))) throw new Error('A different artifact already owns ' + key + '@' + version);
  const [previous] = await tx.select().from(extensionPublishers).where(eq(extensionPublishers.packageKey, key));
  if (previous && previous.publisher !== publisher) {
    if (change?.from !== previous.publisher || change.to !== publisher) throw new Error('Unapproved publisher change for ' + key);
    await tx.update(extensionPublishers).set({ publisher }).where(eq(extensionPublishers.packageKey, key));
  } else {
    if (change) throw new Error('Unexpected publisher change for ' + key);
    if (!previous) {
      // Only a new key can establish trust. A lost pin must not let a
      // different publisher claim the next version of a retained package.
      const [retained] = await tx.select({ version: extensionVersions.version }).from(extensionVersions)
        .where(eq(extensionVersions.packageKey, key)).limit(1);
      if (retained) throw new Error('Missing publisher pin for ' + key);
      await tx.insert(extensionPublishers).values({ packageKey: key, publisher });
    }
  }
  if (!known) await tx.insert(extensionVersions).values({
    packageKey: key, version, publisher, manifest: pkg.manifest, sha256: pkg.sha256,
  });
}

function composition(input: readonly ReleasePackage[], changes: ReleaseAcceptance['publisherChanges'] = {}) {
  const packages = input.map(parseReleasePackage);
  const keys = new Set(packages.map(packageKey));
  if (keys.size !== packages.length) throw new Error('Duplicate package');
  if (Object.keys(changes).some(key => !keys.has(key))) throw new Error('Unknown publisher change');
  return packages;
}

async function verifyFiles(root: string, packages: readonly ReleasePackage[]) {
  // A retired package can still be on disk if another operator lost
  // its connection mid-removal. Check the marker before reading files.
  for (const pkg of packages) {
    await checkReleaseBarrier(root, pkg);
    await readReleaseDirectory(root, pkg);
  }
}

async function writeGeneration(
  tx: ReleaseTransaction, root: string, packages: readonly ReleasePackage[],
  changes: ReleaseAcceptance['publisherChanges'] = {},
) {
  await verifyFiles(root, packages);
  const [{ id: generationId }] = await tx.insert(extensionGenerations).values({}).returning();
  for (const [position, pkg] of packages.entries()) {
    const key = packageKey(pkg);
    await register(tx, pkg, changes[key]);
    await tx.insert(extensionPackages).values({
      generationId, position, packageKey: key, version: pkg.manifest.version,
      source: pkg.source, enabled: pkg.enabled, grants: pkg.grants,
    });
  }
  return generationId;
}

async function movePointer(tx: ReleaseTransaction, previousGeneration: string | null, generationId: string) {
  const pointer = { generationId, previousGeneration };
  if (previousGeneration === null) {
    await tx.insert(extensionActive).values(pointer);
    return;
  }
  const [moved] = await tx.update(extensionActive).set(pointer)
    .where(eq(extensionActive.generationId, previousGeneration)).returning();
  if (!moved) throw new Error('The active generation changed');
}

async function lockCandidate(tx: ReleaseTransaction, expected: string) {
  const [level] = await tx.execute(sql`SHOW transaction_isolation`);
  if (level.transaction_isolation !== 'read committed') throw new Error('Candidate releases require READ COMMITTED');
  await lockRelease(tx, z.uuid().parse(expected));
  // LOCK rejects an autocommit connection and requires operator write privileges.
  await tx.execute(sql`LOCK TABLE extension_active IN ROW EXCLUSIVE MODE`);
}

/** Operator only. Keep the candidate private until the probe has succeeded. */
export async function prepareGeneration(
  tx: ReleaseTransaction, root: string, expected: string, input: readonly ReleasePackage[],
): Promise<string> {
  const packages = composition(input);
  await lockCandidate(tx, expected);
  return writeGeneration(tx, root, packages);
}

/** Operator only. The caller advances its journal in the same transaction. */
export async function publishGeneration(
  tx: ReleaseTransaction, root: string, expected: string, target: string, input: readonly ReleasePackage[],
): Promise<void> {
  const packages = composition(input);
  await lockCandidate(tx, expected);
  if (z.uuid().parse(target).toLowerCase() === expected.toLowerCase()) throw new Error('Expected a different target generation');
  await verifyGeneration(tx, root, target, packages);
  await movePointer(tx, expected, target);
}

/** Check the stored candidate as well as the approved archives, including
 * before running irreversible work and after switching the active pointer. */
export async function verifyGeneration(
  tx: Pick<ReleaseTransaction, 'select'>, root: string, target: string, packages: readonly ReleasePackage[],
) {
  const candidate = await snapshot(tx, z.uuid().parse(target));
  if (!isDeepStrictEqual(candidate.packages, packages)) throw new Error('Candidate composition changed');
  const pins = await tx.select().from(extensionPublishers)
    .where(inArray(extensionPublishers.packageKey, packages.map(packageKey))).for('share');
  const publishers = new Map(pins.map(pin => [pin.packageKey, pin.publisher]));
  for (const pkg of packages) {
    if (publishers.get(packageKey(pkg)) !== pkg.manifest.publisher) throw new Error('Candidate publisher changed');
  }
  await verifyFiles(root, packages);
}

export function createReleaseRegistry(db: Database, root = '/data/extensions') {
  return {
    readActiveRelease: () => snapshot(db),
    readPreviousRelease: (active: string) => snapshot(db, undefined, z.uuid().parse(active)),
    readRelease: (id: string) => snapshot(db, z.uuid().parse(id)),

    /** Operator only. Persist an already resolved composition. Never exposed as an HTTP operation. */
    async acceptRelease(input: readonly ReleasePackage[], options: ReleaseAcceptance,
      beforePublish?: (tx: ReleaseTransaction, generation: string) => Promise<void>) {
      const { actorId, expectedGeneration, publisherChanges = {} } = acceptance.parse(options);
      const packages = composition(input, publisherChanges);
      const planDigest = createHash('sha256').update(JSON.stringify(packages.map(pkg => ({
        key: packageKey(pkg), sha256: pkg.sha256, source: pkg.source, enabled: pkg.enabled, grants: [...pkg.grants].sort(),
      })))).digest('hex');
      return db.transaction(async tx => {
        await lockRelease(tx, expectedGeneration);
        if (await pendingUpdate(tx)) throw new Error('Update already in progress');
        const generationId = await writeGeneration(tx, root, packages, publisherChanges);
        // Data guards and historical mappings must be committed with the pointer.
        // This is a trusted operator callback, never a package entry point.
        await beforePublish?.(tx, generationId);
        await movePointer(tx, expectedGeneration, generationId);
        await tx.insert(extensionOperations).values({
          stage: 'accepted', actorId, previousGeneration: expectedGeneration,
          targetGeneration: generationId, planDigest, result: { publisherChanges },
        });
        return generationId;
      }, { isolationLevel: 'read committed' });
    },
  };
}

export function compareModules(release: SiteRelease, modules: readonly Pick<ModuleDefinition, 'name' | 'version'>[]) {
  const configured = new Map(modules.map(module => [module.name, module.version]));
  const installed = new Map(release.packages.filter(pkg => pkg.enabled && pkg.manifest.kind === 'module')
    .map(({ manifest }) => [manifest.name, manifest.version]));
  const names = new Set([...configured.keys(), ...installed.keys()]);
  return [...names].sort().filter(name => configured.get(name) !== installed.get(name))
    .map(name => ({ name, configured: configured.get(name) ?? null, installed: installed.get(name) ?? null }));
}
