import { seedRevision } from '../../modules/cms/src/revisions/seed.ts';
import { and, eq, or } from 'drizzle-orm';
import type { Database } from '../../packages/db/src/index.ts';
import { entries, redirects } from '../../modules/cms/src/schema.ts';
import { lockEntryWrites } from '../../modules/cms/src/entries/store-postgres.ts';
import { publicPath } from '../../modules/cms/src/paths.ts';
import { defaultLocale } from '../../cms.config.ts';

export type SeedEntry = {
  type: string;
  locale: string;
  translationGroup: string;
  slug: string;
  status: string;
  title: string;
  data: Record<string, unknown>;
  blocks: unknown[];
};

export type SeedEntriesOptions = {
  authorId: number | null;
  publishedAt: (entry: SeedEntry) => Date | null;
};

export type SeedEntriesResult = { inserted: number; untouched: number };

// Seed восстанавливает отсутствующие демо-записи и никогда не меняет существующие:
// правка из админки переживает перезапуск. Запись не создаётся, если есть запись
// с тем же рабочим/опубликованным адресом, исторический резерв или запись
// того же языка в той же группе перевода
// (так переименованная запись не дублируется). Удалённая демо-запись вернётся.
export async function seedEntries(
  db: Database,
  fixtures: readonly SeedEntry[],
  options: SeedEntriesOptions,
): Promise<SeedEntriesResult> {
  const result: SeedEntriesResult = { inserted: 0, untouched: 0 };
  for (const entry of fixtures) {
    const inserted = await db.transaction(async (tx) => {
      // Use the same namespace lock as interactive CMS mutations. Address and
      // translation reservations must be checked on this transaction's view.
      await lockEntryWrites(tx);
      const existing = await tx.select({ id: entries.id }).from(entries).where(or(
        and(eq(entries.type, entry.type), eq(entries.locale, entry.locale),
          or(eq(entries.slug, entry.slug), eq(entries.publishedSlug, entry.slug))),
        and(eq(entries.translationGroup, entry.translationGroup), eq(entries.locale, entry.locale)),
      )).limit(1);
      if (existing.length > 0) return false;
      const reserved = await tx.select({ path: redirects.fromPath }).from(redirects)
        .where(eq(redirects.fromPath, publicPath(entry, defaultLocale))).limit(1);
      if (reserved.length > 0) return false;
      const rows = await tx.insert(entries).values({
        type: entry.type,
        locale: entry.locale,
        translationGroup: entry.translationGroup,
        slug: entry.slug,
        status: entry.status,
        title: entry.title,
        data: entry.data,
        blocks: entry.blocks,
        authorId: options.authorId,
        publishedAt: entry.status === 'published' ? options.publishedAt(entry) : null,
      }).onConflictDoNothing().returning();
      for (const row of rows) await seedRevision(tx as unknown as Database, row);
      return rows.length > 0;
    });
    if (inserted) result.inserted++;
    else result.untouched++;
  }
  return result;
}
