import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { ApiError } from '../../../../packages/module-kit/src/index.ts';
import { entries, entryTerms, revisions, terms } from '../schema.ts';
import { isUniqueViolation, lockEntryWrites } from '../entries/store-postgres.ts';
import { lockCmsWrites } from '../locks.ts';
import type { Term, TermStore, TermTransaction } from './store.ts';
import type { TermFields, TermScope } from './types.ts';

export class PostgresTermStore implements TermStore, TermTransaction {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }

  async list(scope: TermScope) {
    return this.db.select().from(terms).where(and(eq(terms.taxonomy, scope.taxonomy), eq(terms.locale, scope.locale))).orderBy(terms.name, terms.id);
  }
  async find(id: number, lock = false) {
    const query = this.db.select().from(terms).where(eq(terms.id, id));
    const [row] = await (lock ? query.for('key share') : query);
    return row ?? null;
  }
  async insert(term: Omit<Term, 'id'>) {
    const [row] = await this.db.insert(terms).values(term).returning();
    return row;
  }
  async update(id: number, patch: Partial<TermFields>) {
    const [row] = await this.db.update(terms).set(patch).where(eq(terms.id, id)).returning();
    return row;
  }
  async remove(id: number) {
    await this.db.delete(terms).where(eq(terms.id, id));
  }
  async inUse(id: number) {
    const [working] = await this.db.select({ id: entryTerms.entryId }).from(entryTerms).where(eq(entryTerms.termId, id)).limit(1);
    if (working) return true;
    const [published] = await this.db.select({ id: entries.id }).from(entries)
      .innerJoin(revisions, and(eq(entries.id, revisions.entryId), eq(entries.publishedRevisionId, revisions.id)))
      .where(sql`${revisions.snapshot}->'termIds' @> jsonb_build_array(${id}::integer)`).limit(1);
    return Boolean(published);
  }

  async mutate<T>(scope: TermScope | { id: number }, deleting: boolean, work: (tx: TermTransaction) => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(async (tx) => {
        // Пока проверяем использование термина, его нельзя привязать к записи или опубликовать.
        if (deleting) await lockEntryWrites(tx);
        const store = new PostgresTermStore(tx as unknown as Database);
        const target = 'id' in scope ? await store.find(scope.id) : scope;
        if (!target) throw new ApiError(404, 'not_found', 'Термин не найден.');
        const namespace = JSON.stringify(['cms-terms', target.taxonomy, target.locale]);
        await lockCmsWrites(tx, sql`hashtextextended(${namespace}, 0)`);
        return work(store);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, 'term_conflict', 'Термин с таким адресом или перевод уже существует.');
      throw error;
    }
  }
}
