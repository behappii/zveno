import { asc, gt } from 'drizzle-orm';
import type { MigrationDatabase } from '../../../../packages/db/src/migrate.ts';
import { lockEntryWrites } from '../entries/store-postgres.ts';
import { entries } from '../schema.ts';
import { syncSearchEntry } from './indexing.ts';

export async function backfillSearchIndex(db: MigrationDatabase): Promise<void> {
  await db.transaction(async (tx) => {
    await lockEntryWrites(tx);
    let cursor = 0;
    for (;;) {
      const batch = await tx.select({ id: entries.id }).from(entries).where(gt(entries.id, cursor)).orderBy(asc(entries.id)).limit(200);
      if (!batch.length) break;
      for (const { id } of batch) await syncSearchEntry(tx, id);
      cursor = batch[batch.length - 1].id;
    }
  });
}
