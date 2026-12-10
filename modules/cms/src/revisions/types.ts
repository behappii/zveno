import type { Block, EntryRecord } from '../entries/store.ts';
import type { SeoFields } from '../seo/types.ts';
export { seoSchema, type SeoFields } from '../seo/types.ts';
export type RevisionSnapshot = { schemaVersion: 1; title: string; slug: string; data: Record<string, unknown>; blocks: Block[]; seo: SeoFields; termIds: number[] };
export type RevisionAction = 'create' | 'update' | 'publish' | 'unpublish' | 'restore' | 'translate' | 'backfill';
export type RevisionRecord = { id: number; entryId: number; version: number; snapshot: RevisionSnapshot; authorId: number | null; action: RevisionAction; createdAt: Date };
export type NewRevision = Omit<RevisionRecord, 'id'>;
export function snapshotOf(entry: EntryRecord, termIds = entry.termIds ?? []): RevisionSnapshot {
  return structuredClone({ schemaVersion: 1, title: entry.title, slug: entry.slug, data: entry.data, blocks: entry.blocks, seo: entry.seo ?? { noindex: false }, termIds });
}
