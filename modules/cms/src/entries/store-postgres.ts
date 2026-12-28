import { lockCmsWrites } from '../locks.ts';
import { syncSearchEntry } from '../search/indexing.ts';
import type { NewRevision } from '../revisions/types.ts';
import { and, count, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { ApiError, type MediaUsageScope } from '../../../../packages/module-kit/src/index.ts';
import { entries, entryTerms, revisions, terms, redirects } from '../schema.ts';
import {
  slugConflict,
  type Block,
  type EntryListQuery,
  type EntryPatch,
  type EntryRecord,
  type EntryStatus,
  type EntryStore,
  type EntryViewReader,
  type NewEntry,
} from './store.ts';

import type { CmsMutationCommand, CmsMutationTransaction } from './mutations.ts';

type Row = typeof entries.$inferSelect;

function toRecord(row: Row): EntryRecord {
  return {
    ...row,
    status: row.status as EntryStatus,
    data: row.data as Record<string, unknown>,
    blocks: row.blocks as Block[],
  };
}

// В ILIKE знаки % и _ — подстановочные; экранируем их, чтобы искать буквально.
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

// postgres.js отдаёт код ошибки в поле code; Drizzle может завернуть её в cause.
export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; cause?: unknown };
  return candidate.code === '23505' || isUniqueViolation(candidate.cause);
}

export async function lockEntryWrites(db: Pick<Database, 'execute'>) {
  await lockCmsWrites(db, sql`hashtextextended('cms-entry-addresses', 0)`);
}

export class PostgresEntryStore implements EntryStore {
  constructor(readonly db: Database) {}

  async readView<T>(work: (reader: EntryViewReader) => Promise<T>): Promise<T> {
    // Keep the edit token, links and published revision on one MVCC snapshot.
    return this.db.transaction((tx) => work(new PostgresEntryStore(tx as unknown as Database)), {
      isolationLevel: 'repeatable read', accessMode: 'read only',
    });
  }

  async mutate<T>(command: CmsMutationCommand, work: (tx: CmsMutationTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      // A common namespace lock prevents working/published cross-column URL
      // claims racing each other. Always acquire before entry/group locks.
      await lockEntryWrites(tx);
      if (command.kind !== 'create') {
        // Serialize translation-group changes even when different source translations
        // are used. Then lock the latest row; no writes escape this transaction.
        if (command.kind === 'translate' || command.kind === 'remove') {
          const [source] = await tx.select({ group: entries.translationGroup }).from(entries)
            .where(eq(entries.id, command.id));
          if (source) await lockCmsWrites(tx, sql`hashtextextended(${source.group}, 0)`);
        }
        await tx.select().from(entries).where(eq(entries.id, command.id)).for('update');
      }
      return work(new PostgresEntryStore(tx as unknown as Database));
    });
  }

  async list(query: EntryListQuery) {
    const where = and(
      query.types ? inArray(entries.type, [...query.types]) : undefined,
      query.locales ? inArray(entries.locale, [...query.locales]) : undefined,
      query.locale ? eq(entries.locale, query.locale) : undefined,
      query.type ? eq(entries.type, query.type) : undefined,
      query.status ? eq(entries.status, query.status) : undefined,
      query.q ? ilike(entries.title, `%${escapeLike(query.q)}%`) : undefined,
    );
    const rows = await this.db.select().from(entries).where(where)
      .orderBy(desc(entries.updatedAt), desc(entries.id))
      .limit(query.perPage)
      .offset((query.page - 1) * query.perPage);
    const [totals] = await this.db.select({ total: count() }).from(entries).where(where);
    return { items: rows.map(toRecord), total: Number(totals?.total ?? 0) };
  }

  async findById(id: number) {
    const [row] = await this.db.select().from(entries).where(eq(entries.id, id)).limit(1);
    return row ? toRecord(row) : null;
  }

  async findBySlug(type: string, locale: string, slug: string) {
    const [row] = await this.db.select().from(entries).where(and(
      eq(entries.type, type), eq(entries.locale, locale), or(eq(entries.slug, slug), eq(entries.publishedSlug, slug)),
    )).limit(1);
    return row ? toRecord(row) : null;
  }

  async translationsOf(groups: readonly string[]) {
    if (groups.length === 0) return [];
    const rows = await this.db.select({
      id: entries.id,
      locale: entries.locale,
      slug: entries.slug,
      status: entries.status,
      translationGroup: entries.translationGroup,
    }).from(entries).where(inArray(entries.translationGroup, [...new Set(groups)]));
    return rows.map((row) => ({ ...row, status: row.status as EntryStatus }));
  }

  async insert(entry: NewEntry) {
    try {
      const [row] = await this.db.insert(entries).values(entry).returning();
      if (!row) throw new Error('Insert returned no row');
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw slugConflict();
      throw error;
    }
  }

  async update(id: number, patch: EntryPatch, updatedAt: Date) {
    try {
      const [row] = await this.db.update(entries).set({ ...patch, updatedAt, version: sql`${entries.version} + 1` })
        .where(eq(entries.id, id)).returning();
      if (!row) throw new ApiError(404, 'not_found', 'Запись не найдена.');
      return toRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw slugConflict();
      throw error;
    }
  }

  async remove(id: number) {
    await this.db.delete(entries).where(eq(entries.id, id));
  }

  async findRedirect(path: string) {
    const [row] = await this.db.select().from(redirects).where(eq(redirects.fromPath, path));
    return row ?? null;
  }
  async syncRedirects(entryId: number, previousPath: string | null, finalPath: string) {
    try {
      await this.db.delete(redirects).where(and(eq(redirects.entryId, entryId), eq(redirects.fromPath, finalPath)));
      await this.db.update(redirects).set({ toPath: finalPath }).where(eq(redirects.entryId, entryId));
      if (previousPath && previousPath !== finalPath) {
        const existing = await this.findRedirect(previousPath);
        if (existing && existing.entryId !== entryId) throw slugConflict();
        if (!existing) await this.db.insert(redirects).values({ fromPath: previousPath, toPath: finalPath, code: 301, entryId });
      }
    } catch (error) {
      if (isUniqueViolation(error)) throw slugConflict();
      throw error;
    }
  }

  async termIds(entryId: number) {
    const rows = await this.db.select({ id: entryTerms.termId }).from(entryTerms)
      .where(eq(entryTerms.entryId, entryId)).orderBy(entryTerms.termId);
    return rows.map(({ id }) => id);
  }
  async findTerms(ids: number[]) {
    return ids.length ? this.db.select().from(terms).where(inArray(terms.id, ids)) : [];
  }
  async replaceTerms(entryId: number, ids: number[]) {
    await this.db.delete(entryTerms).where(eq(entryTerms.entryId, entryId));
    if (ids.length) await this.db.insert(entryTerms).values(ids.map((termId) => ({ entryId, termId })));
  }

  async insertRevision(input: NewRevision) {
    const [row] = await this.db.insert(revisions).values(input).returning();
    return row;
  }
  async listRevisions(entryId: number, query: { page: number; perPage: number }) {
    const rows = await this.db.select({ id: revisions.id, entryId: revisions.entryId, version: revisions.version, authorId: revisions.authorId, action: revisions.action, createdAt: revisions.createdAt }).from(revisions).where(eq(revisions.entryId, entryId)).orderBy(desc(revisions.version)).limit(query.perPage).offset((query.page - 1) * query.perPage);
    const [total] = await this.db.select({ value: count() }).from(revisions).where(eq(revisions.entryId, entryId));
    return { items: rows, total: total.value };
  }
  async getRevision(entryId: number, revisionId: number) {
    const [row] = await this.db.select().from(revisions).where(and(eq(revisions.entryId, entryId), eq(revisions.id, revisionId)));
    return row ?? null;
  }
  async setPublishedRevision(id: number, revisionId: number | null) {
    const revision = revisionId === null ? null : await this.getRevision(id, revisionId);
    if (revisionId !== null && !revision) throw new Error('Foreign revision');
    // Retain the last published slug as a reservation after unpublish.
    const [row] = await this.db.update(entries).set({ publishedRevisionId: revisionId, ...(revision ? { publishedSlug: revision.snapshot.slug } : {}) }).where(eq(entries.id, id)).returning();
    await syncSearchEntry(this.db, id);
    return toRecord(row);
  }
  async findByMediaId(mediaId: number, scope?: MediaUsageScope) {
    const db = scope?.sourceDb === this.db ? scope.db as Database : this.db;
    return db.select({ id: entries.id, type: entries.type, title: entries.title, locale: entries.locale })
      .from(entries)
      .where(sql`jsonb_path_exists(jsonb_build_array(${entries.blocks}, ${entries.data}, ${entries.seo}), 'strict $.** ? (@.mediaId == $id || @.imageMediaId == $id)', jsonb_build_object('id', ${mediaId}::int)) OR EXISTS (SELECT 1 FROM revisions r WHERE r.entry_id = ${entries.id} AND jsonb_path_exists(r.snapshot, 'strict $.** ? (@.mediaId == $id || @.imageMediaId == $id)', jsonb_build_object('id', ${mediaId}::int)))`)
      .orderBy(entries.id);
  }
}
