import type { BuilderDocument } from '../../packages/block-kit/src/document.ts';
import {
  duplicateDocument,
  missingDocument,
  staleDocument,
  type BuilderStore,
  type DocumentKind,
  type DocumentRecord,
  type NewDocument,
} from '../../modules/builder/src/store.ts';

type StoredDocument = { draft: DocumentRecord; published: DocumentRecord | null; revisions: BuilderDocument[] };

export class MemoryBuilderStore implements BuilderStore {
  private readonly records = new Map<number, StoredDocument>();
  private nextId = 1;

  async list() {
    return [...this.records.values()].reverse().map(({ draft: { document: _document, ...summary } }) => summary);
  }

  async findByMediaId(mediaId: number) {
    function includes(value: unknown): boolean {
      if (!value || typeof value !== 'object') return false;
      return ('mediaId' in value && value.mediaId === mediaId)
        || ('imageMediaId' in value && value.imageMediaId === mediaId) || Object.values(value).some(includes);
    }
    return [...this.records.values()].filter(({ revisions }) => revisions.some(includes))
      .map(({ draft: { id, title, locale, kind, key } }) => ({ id, title, locale, kind, key }));
  }

  async get(id: number) {
    return structuredClone(this.records.get(id)?.draft ?? null);
  }

  async published(kind: DocumentKind, key: string, locale: string) {
    return structuredClone(this.find(kind, key, locale)?.published ?? null);
  }

  async create(input: NewDocument, _actorId: number) {
    if (this.find(input.kind, input.key, input.locale)) throw duplicateDocument();
    const draft = { ...structuredClone(input), id: this.nextId++, revision: 1, publishedRevision: null };
    this.records.set(draft.id, { draft, published: null, revisions: [draft.document] });
    return structuredClone(draft);
  }

  async save(id: number, expectedRevision: number, document: BuilderDocument, title: string, _actorId: number) {
    const record = this.current(id, expectedRevision);
    record.draft = { ...record.draft, document: structuredClone(document), title, revision: expectedRevision + 1 };
    record.revisions.push(record.draft.document);
    return structuredClone(record.draft);
  }

  async publish(id: number, expectedRevision: number, _actorId: number) {
    const record = this.current(id, expectedRevision);
    record.draft = { ...record.draft, publishedRevision: expectedRevision };
    record.published = record.draft;
    return structuredClone(record.draft);
  }

  private find(kind: DocumentKind, key: string, locale: string) {
    for (const record of this.records.values()) {
      if (record.draft.kind === kind && record.draft.key === key && record.draft.locale === locale) return record;
    }
  }

  private current(id: number, revision: number) {
    const record = this.records.get(id);
    if (!record) throw missingDocument();
    if (record.draft.revision !== revision) throw staleDocument();
    return record;
  }
}
