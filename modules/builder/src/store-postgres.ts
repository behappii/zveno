import { and, desc, eq, sql } from 'drizzle-orm';
import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import type { Database } from '../../../packages/db/src/index.ts';
import { ApiError, MAX_DB_INTEGER, type MediaServices, type MediaUsageScope } from '../../../packages/module-kit/src/index.ts';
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

function nodes(document?: BuilderDocument) {
  const result = [...(document?.roots ?? [])];
  for (const node of result) if (node.children) result.push(...node.children);
  return result;
}

const missingMedia = () => new ApiError(400, 'validation_failed', 'Проверьте изображения документа.', {
  document: 'Файл не найден в медиатеке.',
});

function changedMediaIds(document: BuilderDocument, previous?: BuilderDocument) {
  const originals = new Map(nodes(previous).map((node) => [node.id, node]));
  const ids = new Set<number>();
  for (const node of nodes(document)) {
    // An unchanged unavailable block may refer to a file lost before this edit.
    // A copy in a new block must still be checked even if it uses the same ID.
    const old = originals.get(node.id);
    const previousProps = old?.type === node.type && old.version === node.version ? old.props : undefined;
    const pending: [object, unknown][] = [[node.props, previousProps]];
    while (pending.length) {
      const [next, before] = pending.pop()!;
      const prior = before && typeof before === 'object' && Array.isArray(before) === Array.isArray(next)
        ? before as Record<string, unknown> : undefined;
      for (const [key, value] of Object.entries(next)) {
        if (key === 'mediaId' && typeof value === 'number') {
          if (prior?.mediaId === value) continue;
          if (!Number.isInteger(value) || value < 1 || value > MAX_DB_INTEGER) throw missingMedia();
          ids.add(value);
        } else if (value !== null && typeof value === 'object') pending.push([value, prior?.[key]]);
      }
    }
  }
  return [...ids];
}

export class PostgresBuilderStore implements BuilderStore {
  constructor(readonly db: Database, private readonly media: Pick<MediaServices, 'exists'>) {}

  private async checkMedia(transaction: unknown, document: BuilderDocument, previous?: BuilderDocument) {
    const ids = changedMediaIds(document, previous);
    if (!ids.length) return;
    const found = await this.media.exists(ids, { transaction });
    if (ids.some((id) => !found.has(id))) throw missingMedia();
  }

  async list() {
    return this.db.select(summary).from(docs).innerJoin(revisions, current).orderBy(desc(docs.id));
  }

  async findByMediaId(mediaId: number, scope?: MediaUsageScope) {
    const db = scope?.sourceDb === this.db ? scope.db as Database : this.db;
    // Учитываем и блоки отключённых модулей, для которых нет схемы полей.
    return db.select({ id: docs.id, title: revisions.title, locale: docs.locale, kind: docs.kind, key: docs.key })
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
      await this.checkMedia(tx, document);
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
        const [previous] = await tx.select({ document: revisions.document }).from(revisions)
          .where(and(eq(revisions.documentId, id), eq(revisions.revision, expected)));
        await this.checkMedia(tx, draft.document, previous.document);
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
