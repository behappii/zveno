import { and, desc, eq, sql } from 'drizzle-orm';
import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import type { Database } from '../../../packages/db/src/index.ts';
import { builderDocuments as docs, builderRevisions as revisions } from './schema.ts';
import {
  type BuilderStore, type DocumentKind, type NewDocument, duplicateDocument, missingDocument, staleDocument,
} from './store.ts';

const summary = {
  id: docs.id, kind: docs.kind, key: docs.key, locale: docs.locale,
  title: revisions.title, revision: revisions.revision, publishedRevision: docs.publishedRevision,
};
const record = { ...summary, document: revisions.document };
const current = and(eq(docs.id, revisions.documentId), eq(docs.revision, revisions.revision));
const published = and(eq(docs.id, revisions.documentId), eq(docs.publishedRevision, revisions.revision));

export class PostgresBuilderStore implements BuilderStore {
  constructor(private readonly db: Database) {}

  async list() {
    return this.db.select(summary).from(docs).innerJoin(revisions, current).orderBy(desc(docs.id));
  }

  async findByMediaId(mediaId: number) {
    // Учитываем и блоки отключённых модулей, для которых нет схемы полей.
    return this.db.select({ id: docs.id, title: revisions.title, locale: docs.locale, kind: docs.kind, key: docs.key })
      .from(docs).innerJoin(revisions, current)
      .where(sql`EXISTS (
        SELECT 1 FROM ${revisions} AS r
        WHERE r.document_id = ${docs.id} AND r.revision IN (${docs.revision}, ${docs.publishedRevision})
        AND jsonb_path_exists(r.document, 'strict $.** ? (@.mediaId == $id)', jsonb_build_object('id', ${mediaId}::int))
      )`);
  }

  async get(id: number) {
    const [row] = await this.db.select(record).from(docs).innerJoin(revisions, current).where(eq(docs.id, id));
    return row ?? null;
  }

  async published(kind: DocumentKind, key: string, locale: string) {
    const [row] = await this.db.select(record).from(docs).innerJoin(revisions, published)
      .where(and(eq(docs.kind, kind), eq(docs.key, key), eq(docs.locale, locale)));
    return row ?? null;
  }

  async create(input: NewDocument, actorId: number) {
    return this.db.transaction(async (tx) => {
      const { kind, key, locale, title, document } = input;
      const [row] = await tx.insert(docs).values({ kind, key, locale }).onConflictDoNothing().returning();
      if (!row) throw duplicateDocument();
      await tx.insert(revisions).values({ documentId: row.id, revision: row.revision, title, document, authorId: actorId });
      return { ...input, id: row.id, revision: row.revision, publishedRevision: row.publishedRevision };
    });
  }

  async save(id: number, expectedRevision: number, document: BuilderDocument, title: string, actorId: number) {
    return this.change(id, expectedRevision, actorId, { document, title });
  }

  async publish(id: number, expectedRevision: number, actorId: number) {
    return this.change(id, expectedRevision, actorId);
  }

  // Обе операции сериализуются на строке документа до проверки номера редакции.
  private change(id: number, expected: number, actorId: number, draft?: Pick<NewDocument, 'title' | 'document'>) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(docs).where(eq(docs.id, id)).for('update');
      if (!row) throw missingDocument();
      if (row.revision !== expected) throw staleDocument();
      if (draft) {
        const revision = expected + 1;
        await tx.insert(revisions).values({ documentId: id, revision, ...draft, authorId: actorId });
        await tx.update(docs).set({ revision }).where(eq(docs.id, id));
      } else {
        await tx.update(docs).set({ publishedRevision: expected, publishedBy: actorId, publishedAt: new Date() })
          .where(eq(docs.id, id));
      }
      const [saved] = await tx.select(record).from(docs).innerJoin(revisions, current).where(eq(docs.id, id));
      return saved;
    });
  }
}
