import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { entries, revisions } from '../schema.ts';
export class PostgresSiteEntryReader {
  constructor(private readonly db: Database, private readonly types?: readonly string[]) {}

  private filter(id: number) {
    return and(eq(entries.id, id), this.types ? inArray(entries.type, [...this.types]) : undefined);
  }

  async findById(id: number) {
    const [row] = await this.db.select({ id: entries.id, locale: entries.locale }).from(entries).where(this.filter(id));
    return row ?? null;
  }

  async findPublishedById(id: number) {
    const [row] = await this.db.select({ id: entries.id, locale: entries.locale, type: entries.type, snapshot: revisions.snapshot })
      .from(entries).innerJoin(revisions, and(eq(revisions.id, entries.publishedRevisionId), eq(revisions.entryId, entries.id)))
      .where(and(this.filter(id), eq(entries.status, 'published')));
    return row ? { id: row.id, locale: row.locale, type: row.type, slug: row.snapshot.slug } : null;
  }
}
