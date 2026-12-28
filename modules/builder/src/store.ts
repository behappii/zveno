import type { BuilderDocument } from '../../../packages/block-kit/src/document.ts';
import { ApiError, type MediaUsageScope } from '../../../packages/module-kit/src/index.ts';

export type DocumentKind = 'page' | 'template';
export type NewDocument = { kind: DocumentKind; key: string; locale: string; title: string; document: BuilderDocument };
export type DocumentRecord = NewDocument & { id: number; revision: number; publishedRevision: number | null };
export type DocumentSummary = Omit<DocumentRecord, 'document'>;

export interface BuilderStore {
  list(): Promise<DocumentSummary[]>;
  findByMediaId(mediaId: number, scope?: MediaUsageScope): Promise<Pick<DocumentSummary, 'id' | 'title' | 'locale' | 'kind' | 'key'>[]>;
  get(id: number): Promise<DocumentRecord | null>;
  published(kind: DocumentKind, key: string, locale: string): Promise<DocumentRecord | null>;
  create(input: NewDocument, actorId: number): Promise<DocumentRecord>;
  save(id: number, expectedRevision: number, document: BuilderDocument, title: string, actorId: number): Promise<DocumentRecord>;
  publish(id: number, expectedRevision: number, actorId: number): Promise<DocumentRecord>;
}

export const missingDocument = () => new ApiError(404, 'not_found', 'Документ не найден.');
export const staleDocument = () => new ApiError(409, 'conflict', 'Документ уже изменён. Загрузите актуальную версию.');
export const duplicateDocument = () => new ApiError(409, 'conflict', 'Документ с таким адресом и языком уже существует.');
