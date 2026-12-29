import { sql } from 'drizzle-orm';
import type { Database } from '@zveno/db';
import { packageKey, type ReleasePackage } from '@zveno/extension-kit';
import type { ReleaseTransaction } from './registry.ts';

type Reader = Pick<Database, 'execute'>;

function stepsFor(pkg: ReleasePackage) {
  const key = packageKey(pkg);
  const files = new Map(pkg.manifest.files.map(f => [f.path, f.sha256]));
  return pkg.manifest.migrations.map(({ id, path }, position) => {
    const sha256 = files.get(path);
    if (!sha256) throw new Error('Missing migration file for ' + key);
    return { position, id, path, sha256, journalId: `extension:${key}:${id}` };
  });
}

// Compare the entire retained prefix, including after uninstall. Neither an
// earlier version nor the presence of a similarly named journal entry proves
// that the historical SQL is compatible.
async function history(db: Reader, pkg: ReleasePackage, recording?: 'managed' | 'legacy') {
  const key = packageKey(pkg);
  const steps = stepsFor(pkg);
  const records = await db.execute<{
    position: number; migration_id: string; journal_id: string; sha256: string; applied: boolean;
  }>(sql`SELECT h.*, j.id IS NOT NULL AS applied
          FROM extension_migrations h LEFT JOIN _zveno_migrations j ON j.id = h.journal_id
          WHERE h.package_key = ${key} ORDER BY h.position`);
  for (const [position, row] of records.entries()) {
    const step = steps[position];
    if (!step || row.position !== position || row.migration_id !== step.id || row.sha256 !== step.sha256
      || (row.journal_id !== step.id && row.journal_id !== step.journalId)) {
      throw new Error('Incompatible retained schema for ' + key);
    }
    if (!row.applied) throw new Error('Missing migration journal entry for ' + key);
  }
  const remaining = steps.slice(records.length);
  const journal = new Set((await db.execute<{ id: string }>(sql`SELECT id FROM _zveno_migrations`)).map(r => r.id));
  // A crash after DDL, or a lost trailing mapping, can leave *more* applied
  // steps than described by this candidate. Only the operator finishing that
  // exact migration sequence may adopt the unmatched journal entries.
  const allowed = new Set(records.map(row => row.journal_id));
  if (recording) {
    for (const step of remaining) allowed.add(recording === 'managed' ? step.journalId : step.id);
  }
  for (const id of journal) {
    // Only the managed namespace identifies its owner. Legacy IDs are
    // matched exactly against the approved source steps, never by prefix.
    if (id.startsWith(`extension:${key}:`) && !allowed.has(id)) throw new Error('Unmapped journal entry for ' + key);
  }
  return { key, remaining, journal };
}

export async function pendingReleaseMigrations(db: Reader, pkg: ReleasePackage) {
  const { key, remaining, journal } = await history(db, pkg);
  if (remaining.some(step => journal.has(step.id) || journal.has(step.journalId))) {
    throw new Error('Unmapped journal entry for ' + key);
  }
  return remaining;
}

/** Only after verifying an original source build or completing approved SQL. */
export async function recordReleaseMigrations(
  tx: Pick<ReleaseTransaction, 'execute'>, pkg: ReleasePackage, mode: 'legacy' | 'managed',
) {
  const { key, remaining, journal } = await history(tx, pkg, mode);
  for (const step of remaining) {
    const journalId = mode === 'legacy' ? step.id : step.journalId;
    if (journal.has(mode === 'legacy' ? step.journalId : step.id)) throw new Error('Unmapped journal entry for ' + key);
    if (!journal.has(journalId)) throw new Error('Missing migration journal entry for ' + key);
    await tx.execute(sql`INSERT INTO extension_migrations (package_key, position, migration_id, journal_id, sha256)
      VALUES (${key}, ${step.position}, ${step.id}, ${journalId}, ${step.sha256})`);
  }
}

/** Only for verified source adoption or an approved service inside the release transaction. */
export async function claimServiceTasks(tx: Reader, key: string, tasks: readonly { id: string }[]) {
  for (const { id } of tasks) {
    await tx.execute(sql`INSERT INTO extension_task_owners (task_id, package_key) VALUES (${id}, ${key})
      ON CONFLICT (task_id) DO NOTHING`);
    const [existing] = await tx.execute(sql`SELECT package_key FROM extension_task_owners WHERE task_id = ${id}`);
    if (existing?.package_key !== key) throw new Error('Conflicting task owner for ' + id);
  }
}
