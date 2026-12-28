import { and, asc, eq, gt, notExists, notInArray, type SQL } from 'drizzle-orm';
import type { MigrationQueries } from '@zveno/db/migrate';
import { lockEntryWrites } from '../entries/store-postgres.ts';
import { entries, entrySearch } from '../schema.ts';
import { syncSearchEntry } from './indexing.ts';

async function backfill(tx: MigrationQueries, filter?: SQL): Promise<void> {
  await lockEntryWrites(tx);
  let cursor = 0;
  for (;;) {
    const batch = await tx.select({ id: entries.id }).from(entries)
      .where(and(gt(entries.id, cursor), filter)).orderBy(asc(entries.id)).limit(200);
    if (!batch.length) break;
    for (const { id } of batch) await syncSearchEntry(tx, id);
    cursor = batch[batch.length - 1].id;
  }
}

export function backfillSearchIndex(tx: MigrationQueries): Promise<void> {
  return backfill(tx);
}

export function backfillExtraSearchIndex(tx: MigrationQueries): Promise<void> {
  const currentDocument = tx.select({ entryId: entrySearch.entryId }).from(entrySearch).where(and(
    eq(entrySearch.entryId, entries.id),
    eq(entrySearch.revisionId, entries.publishedRevisionId),
    eq(entrySearch.locale, entries.locale),
  ));
  return backfill(tx, and(
    notInArray(entries.type, ['page', 'post']),
    eq(entries.status, 'published'),
    notExists(currentDocument),
  ));
}
