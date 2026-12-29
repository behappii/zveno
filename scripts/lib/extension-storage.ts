import { isDeepStrictEqual } from 'node:util';
import type { Database } from '@zveno/db';
import { sql } from 'drizzle-orm';
import { packageKey, type ReleasePackage } from '@zveno/extension-kit';
import { parseDataPolicy, registerDataPolicy, requireDataPolicy, type ReleaseTransaction } from '@zveno/extension-runtime';
import { parseMediaPolicy, releaseMedia, retainMedia } from '@zveno/kernel/media/retained';
import type { OperatorCandidate } from './operator-catalog.ts';

/** Check operator decisions that are already knowable before privileged SQL or JS.
 * Actual tables and foreign keys are verified during registration after DDL. */
export async function preflightStorage(db: Pick<Database, 'execute'>, { key, storage }: OperatorCandidate) {
  const [stored] = await db.execute<{ policy: string }>(sql`
    SELECT policy::text FROM extension_data_policies WHERE package_key = ${key}
  `);
  if (stored && (!storage || !isDeepStrictEqual(parseDataPolicy(JSON.parse(stored.policy)), storage.data))) {
    throw new Error('Incompatible retained data policy');
  }
  if (!storage) return;
  const rows = await db.execute<{ table_name: string; package_key: string }>(sql`
    SELECT table_name, package_key FROM extension_data_tables
    WHERE package_key = ${key}
      OR table_name IN (SELECT jsonb_array_elements_text(${JSON.stringify(storage.data.tables)}::jsonb))
  `);
  if (rows.some(row => row.package_key !== key || !storage.data.tables.includes(row.table_name))
    || (stored && rows.length !== storage.data.tables.length)) {
    throw new Error('Inconsistent retained data ownership');
  }
}

export async function registerStorage(tx: ReleaseTransaction, candidate: OperatorCandidate) {
  const { storage, key, entry } = candidate;
  if (!storage) {
    if (entry.manifest.migrations.length || entry.manifest.capabilities.includes('database')) {
      throw new Error('Missing storage policy for ' + key);
    }
    return;
  }
  await registerDataPolicy(tx, key, entry.sha256, storage.data);
  await tx.execute(sql`INSERT INTO extension_media_policies (package_key, sha256, policy)
    VALUES (${key}, ${entry.sha256}, ${JSON.stringify(storage.media)}::jsonb)
    ON CONFLICT (package_key) DO UPDATE SET sha256 = EXCLUDED.sha256, policy = EXCLUDED.policy`);
}

export async function retainStorage(tx: ReleaseTransaction, pkg: ReleasePackage) {
  const key = packageKey(pkg);
  const [stored] = await tx.execute<{ policy: string; sha256: string }>(sql`
    SELECT policy::text, sha256 FROM extension_media_policies WHERE package_key = ${key} FOR UPDATE
  `);
  if (!stored && !pkg.manifest.migrations.length && !pkg.manifest.capabilities.includes('database')) return;
  if (!stored || stored.sha256 !== pkg.sha256) throw new Error('Missing media policy for ' + key);
  await requireDataPolicy(tx, key, pkg.sha256);
  await retainMedia(tx, key, parseMediaPolicy(JSON.parse(stored.policy)));
}

export async function reactivateStorage(tx: ReleaseTransaction, candidate: OperatorCandidate) {
  await registerStorage(tx, candidate);
  if (candidate.storage) await releaseMedia(tx, candidate.key);
}
