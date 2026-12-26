import type { CatalogItem } from '../../../packages/block-kit/src/catalog.ts';
import type { DocumentSummary } from '../src/store.ts';

export type CatalogResponse = { blocks: CatalogItem[]; locales: string[]; defaultLocale: string };

export const pagesPath = '/admin/builder/pages';
export const documentsPath = '/api/builder/documents';
export const catalogPath = '/api/builder/catalog';

export function publicPath({ locale, key }: Pick<DocumentSummary, 'locale' | 'key'>) {
  return `/pages/${encodeURIComponent(locale)}/${encodeURIComponent(key)}`;
}

export function publicationLabel({ revision, publishedRevision }: Pick<DocumentSummary, 'revision' | 'publishedRevision'>) {
  if (publishedRevision === null) return 'Черновик';
  return publishedRevision === revision ? 'Опубликовано' : 'Есть изменения';
}

export function editableField(type: string) {
  return ['text', 'textarea', 'url', 'boolean', 'select'].includes(type);
}
