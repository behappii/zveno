import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '@zveno/db';

// Keep public compatible with older writers. Elsewhere the original key
// seeds the schema hash, so all callers share the same lock namespace.
export async function lockCmsWrites(tx: Pick<Database, 'execute'>, publicKey: SQL) {
  const [row] = await tx.execute(sql`
    SELECT current_schema() AS namespace, pg_advisory_xact_lock(
      CASE WHEN current_schema() = 'public' THEN ${publicKey}
        ELSE hashtextextended(current_schema()::text, ${publicKey})
      END
    )`);
  if (row.namespace == null) throw new Error('CMS writes require a current PostgreSQL schema');
}

export async function lockEntryWrites(db: Pick<Database, 'execute'>) {
  await lockCmsWrites(db, sql`hashtextextended('cms-entry-addresses', 0)`);
}
