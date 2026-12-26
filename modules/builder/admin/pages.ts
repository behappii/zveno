import type { CatalogItem } from '../../../packages/block-kit/src/catalog.ts';
import type { DocumentSummary } from '../src/store.ts';

export type CatalogResponse = {
  blocks: CatalogItem[];
  targets: { key: string; label: string; path: string }[];
  locales: string[];
  defaultLocale: string;
};

export const pagesPath = '/admin/builder/pages';
export const documentsPath = '/api/builder/documents';
export const catalogPath = '/api/builder/catalog';

export function availableBlocks({ blocks }: CatalogResponse, { kind, key }: Pick<DocumentSummary, 'kind' | 'key'>) {
  return blocks.filter(block => !block.target || (kind === 'template' && block.target === key));
}

export function publicPath(
  { locale, key, kind }: Pick<DocumentSummary, 'locale' | 'key' | 'kind'>, catalog?: CatalogResponse, slug?: string,
) {
  if (kind === 'template') {
    if (!catalog) return '';
    const target = catalog.targets.find(item => item.key === key);
    if (!target || !slug) return '';
    const prefix = locale === catalog.defaultLocale ? '' : '/' + encodeURIComponent(locale);
    return prefix + target.path.replace(':slug', encodeURIComponent(slug));
  }
  return `/pages/${encodeURIComponent(locale)}/${encodeURIComponent(key)}`;
}

export function publicationLabel({ revision, publishedRevision }: Pick<DocumentSummary, 'revision' | 'publishedRevision'>) {
  if (publishedRevision === null) return 'Черновик';
  return publishedRevision === revision ? 'Опубликовано' : 'Есть изменения';
}

export function editableField(type: string) {
  return ['text', 'textarea', 'url', 'boolean', 'select'].includes(type);
}
