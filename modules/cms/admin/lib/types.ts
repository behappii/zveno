import type { BlockInfo, StoredBlock } from './blocks.ts';
import type { FieldInfo } from './fields.ts';
import type { AuthUser } from '../../../../packages/module-kit/src/index.ts';

export type TypeInfo = { name: string; label: string; fields: FieldInfo[] };

export type TaxonomyInfo = { name: string; hierarchical: boolean; contentTypes: string[] };
export type TermInfo = { id: number; name: string; slug: string; locale: string; taxonomy: string; parentId: number | null; translationGroup: string };
export type TypesResponse = { locales: string[]; defaultLocale: string; types: TypeInfo[]; taxonomies: TaxonomyInfo[] };

export type TranslationInfo = { id: number; locale: string; status: string; slug?: string };

export type EntryItem = {
  id: number;
  type: string;
  locale: string;
  slug: string;
  status: string;
  title: string;
  updatedAt: string;
  translations: TranslationInfo[];
};

export type EntryList = { items: EntryItem[]; total: number; page: number; perPage: number };

export type EntryDetails = EntryItem & {
  seo: { title?: string; description?: string; imageMediaId?: number; noindex: boolean };
  data: Record<string, unknown>;
  blocks: StoredBlock[];
  termIds?: number[];
  authorId: number | null;
  publicPath: string;
  publishedRevisionId: number | null;
  hasUnpublishedChanges: boolean;
};

export type BlocksResponse = { blocks: BlockInfo[] };

export type EntrySidebarContext = {
  entry: EntryDetails;
  user: AuthUser | null;
  canEdit: boolean;
  busy: boolean;
  dirty: boolean;
  locales: string[];
  listPath: string;
  draftSlug: string;
  run: (action: () => Promise<void>) => Promise<void>;
  updateEntry: (action: () => Promise<EntryDetails>, notice: string) => Promise<void>;
};


export type EntrySeoContext = {
  seo: EntryDetails['seo'];
  errors: Record<string, string>;
  disabled: boolean;
  setSeo: (values: Partial<EntryDetails['seo']>) => void;
};

export type EntryTermsContext = {
  taxonomies: TaxonomyInfo[];
  type: string;
  locale: string;
  termIds: number[];
  disabled: boolean;
  error?: string;
  setTermIds: (ids: number[]) => void;
};

export type VisualEntryContext = {
  entry: EntryDetails;
  title: string;
  slug: string;
  data: Record<string, unknown>;
  blocks: StoredBlock[];
  errors: Record<string, string>;
  busy: boolean;
  dirty: boolean;
  failure: string | null;
  notice: string | null;
  onchange: (blocks: StoredBlock[]) => void;
  onclose: () => void;
  onsave: () => void;
  onpublish?: () => void;
};
