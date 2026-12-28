import type { RedirectStore, RedirectRecord } from '../redirects/store.ts';
import type { Term } from '../taxonomies/store.ts';
import type { NewRevision, RevisionRecord, SeoFields } from '../revisions/types.ts';
import { ApiError, type MediaUsageScope } from '../../../../packages/module-kit/src/index.ts';

import type { CmsMutationCommand, CmsMutationStore, CmsMutationTransaction } from './mutations.ts';

export type EntryStatus = 'draft' | 'published';

export type Block = {
  type: string;
  version: number;
  props: Record<string, unknown>;
};

export type EntryRecord = {
  termIds?: number[];
  id: number;
  version: number;
  type: string;
  locale: string;
  translationGroup: string;
  slug: string;
  status: EntryStatus;
  title: string;
  data: Record<string, unknown>;
  blocks: Block[];
  seo: SeoFields;
  publishedRevisionId: number | null;
  publishedSlug: string | null;
  authorId: number | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewEntry = Omit<EntryRecord, 'id' | 'version' | 'seo' | 'publishedRevisionId' | 'publishedSlug'> & { version?: number; seo?: SeoFields };

export type EntryPatch = Partial<Pick<
  EntryRecord,
  'title' | 'slug' | 'data' | 'blocks' | 'seo' | 'status' | 'publishedAt'
>>;

export type EntryListQuery = {
  types?: readonly string[];
  locales?: readonly string[];
  locale?: string;
  type?: string;
  status?: EntryStatus;
  q?: string;
  page: number;
  perPage: number;
};

export type TranslationRow = {
  id: number;
  locale: string;
  slug: string;
  status: EntryStatus;
  translationGroup: string;
};

export type MediaUsageRow = { id: number; type: string; title: string; locale: string };

export type EntryViewReader = Pick<EntryStore, 'findById' | 'termIds' | 'translationsOf' | 'getRevision' | 'listRevisions'>;

export interface EntryStore extends CmsMutationStore, RedirectStore {
  readView<T>(work: (reader: EntryViewReader) => Promise<T>): Promise<T>;
  termIds(entryId: number): Promise<number[]>;
  findTerms(ids: number[]): Promise<Term[]>;
  replaceTerms(entryId: number, ids: number[]): Promise<void>;
  insertRevision(revision: NewRevision): Promise<RevisionRecord>;
  listRevisions(entryId: number, query: { page: number; perPage: number }): Promise<{ items: Omit<RevisionRecord, 'snapshot'>[]; total: number }>;
  getRevision(entryId: number, revisionId: number): Promise<RevisionRecord | null>;
  setPublishedRevision(id: number, revisionId: number | null): Promise<EntryRecord>;
  list(query: EntryListQuery): Promise<{ items: EntryRecord[]; total: number }>;
  findById(id: number): Promise<EntryRecord | null>;
  findBySlug(type: string, locale: string, slug: string): Promise<EntryRecord | null>;
  translationsOf(groups: readonly string[]): Promise<TranslationRow[]>;
  insert(entry: NewEntry): Promise<EntryRecord>;
  update(id: number, patch: EntryPatch, updatedAt: Date): Promise<EntryRecord>;
  remove(id: number): Promise<void>;
  findByMediaId(mediaId: number, scope?: MediaUsageScope): Promise<MediaUsageRow[]>;
}

// Как в Postgres: ключ mediaId с этим числом на любой глубине, любая версия блока.
function hasMediaId(value: unknown, mediaId: number): boolean {
  if (Array.isArray(value)) return value.some((item) => hasMediaId(item, mediaId));
  if (value === null || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, inner]) =>
    ((key === 'mediaId' || key === 'imageMediaId') && inner === mediaId) || hasMediaId(inner, mediaId));
}

export function slugConflict(): ApiError {
  const message = 'Этот адрес уже занят другой записью того же типа и языка.';
  return new ApiError(409, 'conflict', message, { slug: message });
}

export class MemoryEntryStore implements EntryStore {
  private rows: EntryRecord[] = [];
  private nextId = 1;
  private revisions: RevisionRecord[] = [];
  private nextRevisionId = 1;
  private redirects: RedirectRecord[] = [];
  private pending: Promise<void> = Promise.resolve();

  async readView<T>(work: (reader: EntryViewReader) => Promise<T>): Promise<T> {
    const reader = new MemoryEntryStore();
    reader.rows = structuredClone(this.rows);
    reader.revisions = structuredClone(this.revisions);
    return work(reader);
  }

  async mutate<T>(_command: CmsMutationCommand, work: (tx: CmsMutationTransaction) => Promise<T>): Promise<T> {
    const previous = this.pending;
    let release!: () => void;
    this.pending = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    // Work against an isolated copy: failures never expose partial writes.
    const tx = new MemoryEntryStore();
    tx.rows = structuredClone(this.rows);
    tx.nextId = this.nextId;
    tx.revisions = structuredClone(this.revisions);
    tx.nextRevisionId = this.nextRevisionId;
    tx.redirects = structuredClone(this.redirects);
    try {
      const result = await work(tx);
      this.rows = tx.rows;
      this.nextId = tx.nextId;
      this.revisions = tx.revisions;
      this.nextRevisionId = tx.nextRevisionId;
      this.redirects = tx.redirects;
      return result;
    } finally { release(); }
  }

  private taken(type: string, locale: string, slug: string, exceptId?: number) {
    return this.rows.some((row) =>
      row.id !== exceptId && row.type === type && row.locale === locale && (row.slug === slug || row.publishedSlug === slug));
  }

  async list(query: EntryListQuery) {
    const needle = query.q?.toLowerCase();
    const matched = this.rows
      .filter((row) => !query.types || query.types.includes(row.type))
      .filter((row) => !query.locales || query.locales.includes(row.locale))
      .filter((row) => !query.locale || row.locale === query.locale)
      .filter((row) => !query.type || row.type === query.type)
      .filter((row) => !query.status || row.status === query.status)
      .filter((row) => !needle || row.title.toLowerCase().includes(needle))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.id - a.id);
    const start = (query.page - 1) * query.perPage;
    return {
      items: matched.slice(start, start + query.perPage).map((row) => structuredClone(row)),
      total: matched.length,
    };
  }

  async findById(id: number) {
    const row = this.rows.find((candidate) => candidate.id === id);
    return row ? structuredClone(row) : null;
  }

  async findBySlug(type: string, locale: string, slug: string) {
    const row = this.rows.find((candidate) =>
      candidate.type === type && candidate.locale === locale && (candidate.slug === slug || candidate.publishedSlug === slug));
    return row ? structuredClone(row) : null;
  }

  async translationsOf(groups: readonly string[]) {
    return this.rows
      .filter((row) => groups.includes(row.translationGroup))
      .map(({ id, locale, slug, status, translationGroup }) => ({
        id, locale, slug, status, translationGroup,
      }));
  }

  async insert(entry: NewEntry) {
    if (this.taken(entry.type, entry.locale, entry.slug)) throw slugConflict();
    const row: EntryRecord = { ...structuredClone(entry), seo: entry.seo ?? { noindex: false }, publishedRevisionId: null, publishedSlug: null, version: entry.version ?? 1, id: this.nextId++ };
    this.rows.push(row);
    return structuredClone(row);
  }

  async update(id: number, patch: EntryPatch, updatedAt: Date) {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row) throw new ApiError(404, 'not_found', 'Запись не найдена.');
    if (patch.slug !== undefined && this.taken(row.type, row.locale, patch.slug, id)) {
      throw slugConflict();
    }
    Object.assign(row, structuredClone(patch), { updatedAt, version: row.version + 1 });
    return structuredClone(row);
  }

  async remove(id: number) {
    this.rows = this.rows.filter((row) => row.id !== id);
    this.revisions = this.revisions.filter((row) => row.entryId !== id);
    this.redirects = this.redirects.filter((row) => row.entryId !== id);
  }

  async findRedirect(path: string) {
    return structuredClone(this.redirects.find((row) => row.fromPath === path) ?? null);
  }
  async syncRedirects(entryId: number, previousPath: string | null, finalPath: string) {
    this.redirects = this.redirects.filter((row) => row.entryId !== entryId || row.fromPath !== finalPath);
    for (const row of this.redirects) if (row.entryId === entryId) row.toPath = finalPath;
    if (previousPath && previousPath !== finalPath) {
      const existing = await this.findRedirect(previousPath);
      if (existing && existing.entryId !== entryId) throw slugConflict();
      if (!existing) this.redirects.push({ fromPath: previousPath, toPath: finalPath, code: 301, entryId });
    }
  }

  async termIds(entryId: number) {
    return [...(this.rows.find(({ id }) => id === entryId)?.termIds ?? [])];
  }
  async findTerms(_ids: number[]): Promise<Term[]> { return []; }
  async replaceTerms(entryId: number, ids: number[]) {
    const row = this.rows.find(({ id }) => id === entryId);
    if (!row) throw new Error('Entry not found');
    row.termIds = [...ids];
  }
  async insertRevision(input: NewRevision) {
    if (this.revisions.some((r) => r.entryId === input.entryId && r.version === input.version)) throw new Error('Duplicate revision');
    const row = { ...structuredClone(input), id: this.nextRevisionId++ };
    this.revisions.push(row);
    return structuredClone(row);
  }
  async listRevisions(entryId: number, query: { page: number; perPage: number }) {
    const rows = this.revisions.filter((r) => r.entryId === entryId).sort((a, b) => b.version - a.version);
    return { items: rows.slice((query.page - 1) * query.perPage, query.page * query.perPage).map(({ snapshot: _snapshot, ...r }) => structuredClone(r)), total: rows.length };
  }
  async getRevision(entryId: number, revisionId: number) {
    return structuredClone(this.revisions.find((r) => r.entryId === entryId && r.id === revisionId) ?? null);
  }
  async setPublishedRevision(id: number, revisionId: number | null) {
    const row = this.rows.find((r) => r.id === id)!;
    const revision = revisionId === null ? null : await this.getRevision(id, revisionId);
    if (revisionId !== null && !revision) throw new Error('Foreign revision');
    row.publishedRevisionId = revisionId;
    // Retain the last published slug as a reservation after unpublish.
    if (revision) row.publishedSlug = revision.snapshot.slug;
    return structuredClone(row);
  }
  async findByMediaId(mediaId: number) {
    return this.rows
      .filter((row) => hasMediaId([row.blocks, row.data, row.seo, ...this.revisions.filter((r) => r.entryId === row.id).map((r) => r.snapshot)], mediaId))
      .sort((a, b) => a.id - b.id)
      .map(({ id, type, title, locale }) => ({ id, type, title, locale }));
  }
}
