import { and, eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { entries, revisions, entrySearch } from '../schema.ts';
import { extractSearchText } from './extract.ts';

export function searchConfig(locale: string): string {
  return locale === 'ru' ? 'pg_catalog.russian' : locale === 'en' ? 'pg_catalog.english' : 'pg_catalog.simple';
}

// Caller owns the publication/seed/backfill transaction and its write lock.
export async function syncSearchEntry(db: Pick<Database, 'select' | 'delete' | 'insert'>, entryId: number): Promise<void> {
  const [row] = await db.select({ type: entries.type, locale: entries.locale, status: entries.status,
    revisionId: revisions.id, snapshot: revisions.snapshot }).from(entries)
    .innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId)))
    .where(eq(entries.id, entryId));
  if (!row || row.status !== 'published'
    || !['page', 'post'].includes(row.type) || row.snapshot.seo?.noindex === true) {
    await db.delete(entrySearch).where(eq(entrySearch.entryId, entryId));
    return;
  }
  const config = searchConfig(row.locale);
  const body = extractSearchText(row.snapshot.blocks);
  const document = sql`setweight(to_tsvector(${config}::regconfig, ${row.snapshot.title}), 'A') || setweight(to_tsvector(${config}::regconfig, ${body}), 'B')`;
  await db.insert(entrySearch).values({ entryId, locale: row.locale, revisionId: row.revisionId, document })
    .onConflictDoUpdate({ target: entrySearch.entryId, set: { locale: row.locale, revisionId: row.revisionId, document } });
}
