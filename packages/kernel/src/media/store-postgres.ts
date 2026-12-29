import { and, count, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { media, type Database } from '@zveno/db';
import type { MediaListQuery, MediaRecord, MediaStore, MediaVariant, NewMedia } from './store.ts';

type MediaRow = typeof media.$inferSelect;

function toRecord({ deleting: _deleting, ...row }: MediaRow): MediaRecord {
  return {
    ...row,
    alt: row.alt as Record<string, string>,
    variants: row.variants as MediaVariant[],
  };
}

// В ILIKE знаки % и _ — подстановочные, \ — экранирующий; ищем их буквально.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export class PostgresMediaStore implements MediaStore {
  constructor(readonly db: Database) {}

  async insert(input: NewMedia) {
    const [row] = await this.db.insert(media).values(input).returning();
    return toRecord(row!);
  }

  async findById(id: number) {
    const [row] = await this.db.select().from(media).where(eq(media.id, id)).limit(1);
    return row ? toRecord(row) : null;
  }

  async findMany(ids: readonly number[]) {
    if (ids.length === 0) return [];
    const rows = await this.db.select().from(media).where(and(eq(media.deleting, false), inArray(media.id, [...ids])));
    return rows.map(toRecord);
  }

  async existingIds(ids: readonly number[], transaction?: unknown) {
    if (!ids.length) return new Set<number>();
    const db = (transaction ?? this.db) as Database;
    const query = db.select({ id: media.id }).from(media)
      .where(and(eq(media.deleting, false), inArray(media.id, [...ids]))).orderBy(media.id);
    const rows = await (transaction ? query.for('share') : query);
    return new Set(rows.map(({ id }) => id));
  }

  async isRetained(id: number, transaction?: unknown) {
    const db = (transaction ?? this.db) as Database;
    const rows = await db.execute(sql`
      SELECT 1 FROM extension_retained_media WHERE media_id = ${id} LIMIT 1
    `);
    return rows.length !== 0;
  }

  async reserveRemoval(id: number, check: (transaction: unknown) => Promise<void>) {
    return this.db.transaction(async (tx) => {
      // Writers hold FOR SHARE until commit. Under READ COMMITTED the next
      // statement sees all their references, including those just committed.
      const [row] = await tx.select().from(media).where(eq(media.id, id)).for('update');
      if (!row) return null;
      await check(tx);
      if (!row.deleting) await tx.update(media).set({ deleting: true }).where(eq(media.id, id));
      return toRecord(row);
    }, { isolationLevel: 'read committed' });
  }

  async list(query: MediaListQuery) {
    const where = query.q ? ilike(media.originalName, `%${escapeLike(query.q)}%`) : undefined;
    const rows = await this.db.select().from(media).where(where)
      .orderBy(desc(media.createdAt), desc(media.id))
      .limit(query.perPage)
      .offset((query.page - 1) * query.perPage);
    const [totals] = await this.db.select({ total: count() }).from(media).where(where);
    return { items: rows.map(toRecord), total: Number(totals?.total ?? 0) };
  }

  async updateAlt(id: number, alt: Record<string, string>) {
    const [row] = await this.db.update(media).set({ alt }).where(eq(media.id, id)).returning();
    return row ? toRecord(row) : null;
  }

  async remove(id: number) {
    await this.db.delete(media).where(eq(media.id, id));
  }

  async findByKeyPrefix(prefix: string) {
    const pattern = `${escapeLike(prefix)}%`;
    const rows = await this.db.select().from(media).where(and(eq(media.deleting, false), sql`(
      ${media.key} LIKE ${pattern}
      OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(${media.variants}) AS variant
        WHERE variant->>'key' LIKE ${pattern}
      )
    )`)).orderBy(media.id);
    return rows.map(toRecord);
  }

  async replaceKeys(id: number, key: string, variants: MediaVariant[]) {
    const [updated] = await this.db.update(media).set({ key, variants })
      .where(and(eq(media.id, id), eq(media.deleting, false))).returning({ id: media.id });
    if (!updated) throw new Error('Media is missing or pending removal.');
  }
}
