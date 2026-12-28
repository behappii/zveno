export type Block = {
  type: string;
  version: number;
  props: Record<string, unknown>;
};

export type ContentEntry = {
  termIds?: readonly number[];
  id: number;
  type: string;
  locale: string;
  translationGroup: string;
  slug: string;
  status: string;
  title: string;
  data: Record<string, unknown>;
  blocks: Block[];
  publishedAt?: string | Date | null;
};

export type Pagination = { page: number; perPage: number; total: number; pages: number; previous?: string; next?: string };

export type ArchiveCard = Pick<ContentEntry,
  'id' | 'type' | 'locale' | 'translationGroup' | 'slug' | 'title' | 'data' | 'publishedAt'>;

export type TranslationLink = {
  locale: string;
  label: string;
  href: string;
};

export type TemplateContent = {
  entry: ContentEntry | null;
  /** Complete entries for themes without paged archive support. */
  entries?: readonly ContentEntry[];
  archive?: {
    items: readonly ArchiveCard[];
    pagination: Pagination;
  };
  menus?: { header: readonly { label: string; href: string }[]; footer: readonly { label: string; href: string }[] };
  blockVersions?: Record<string, number>;
};

export type TemplateSampleProps = TemplateContent & {
  builderPage?: { title: string; roots: readonly { type: string; props: Record<string, unknown> }[] };
  settings?: Record<string, unknown>;
  translations?: readonly TranslationLink[];
};

/** Produce fresh, synthetic data without a request or database access. */
export type TemplateSample = (context: {
  locale: string;
  archiveMode: 'full' | 'paged';
}) => TemplateSampleProps | readonly TemplateSampleProps[];

export type RequiredTemplate = { name: string; sample?: TemplateSample };
