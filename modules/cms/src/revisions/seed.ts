import { syncSearchEntry } from '../search/indexing.ts';
import { eq } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { entries, revisions } from '../schema.ts';
import { snapshotOf } from './types.ts';
import type { EntryRecord } from '../entries/store.ts';
// For direct fixtures/seeds: callers own the transaction containing INSERT.
export async function seedRevision(db: Database, row: typeof entries.$inferSelect) {
  const [revision] = await db.insert(revisions).values({ entryId: row.id, version: row.version,
    snapshot: snapshotOf(row as EntryRecord), authorId: row.authorId, action: 'backfill', createdAt: row.updatedAt }).returning();
  if (row.status === 'published') await db.update(entries).set({ publishedRevisionId: revision.id, publishedSlug: row.slug }).where(eq(entries.id, row.id));
  await syncSearchEntry(db, row.id);
}
