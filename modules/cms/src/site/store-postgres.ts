import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { entries, revisions } from '../schema.ts';
export class PostgresSiteEntryReader {
  constructor(private readonly db: Database, private readonly types?: readonly string[]) {}

  private filter(ids: readonly number[], locale: string) {
    return and(inArray(entries.id, ids), eq(entries.locale, locale), this.types ? inArray(entries.type, this.types) : undefined);
  }

  async findByIds(ids: readonly number[], locale: string) {
    if (ids.length === 0) return [];
    return this.db.select({ id: entries.id }).from(entries).where(this.filter(ids, locale));
  }

  async findPublishedByIds(ids: readonly number[], locale: string) {
    if (ids.length === 0) return [];
    return this.db.select({
      id: entries.id, locale: entries.locale, type: entries.type, slug: sql<string>`${revisions.snapshot}->>'slug'`,
    })
      .from(entries).innerJoin(revisions, and(eq(revisions.id, entries.publishedRevisionId), eq(revisions.entryId, entries.id)))
      .where(and(this.filter(ids, locale), eq(entries.status, 'published')));
  }
}
