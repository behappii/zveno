import type { Snippet } from 'svelte';
import type { BuilderStyle } from '../../block-kit/src/layout.ts';

export type Block = {
  type: string;
  version: number;
  props: Record<string, unknown>;
};

export type ImageData = {
  src: string;
  width: number;
  height: number;
  alt: string;
  sources: Array<{ type: 'image/avif' | 'image/webp'; srcset: string }>;
};

export function isImageData(value: unknown): value is ImageData {
  if (value === null || typeof value !== 'object') return false;
  const image = value as Record<string, unknown>;
  return typeof image.src === 'string'
    && typeof image.alt === 'string'
    && typeof image.width === 'number' && Number.isFinite(image.width)
    && typeof image.height === 'number' && Number.isFinite(image.height)
    && Array.isArray(image.sources)
    && image.sources.every((source) => source !== null && typeof source === 'object'
      && ((source as { type?: unknown }).type === 'image/avif' || (source as { type?: unknown }).type === 'image/webp')
      && typeof (source as { srcset?: unknown }).srcset === 'string');
}

// srcset "адрес 480w, адрес 960w": каждый адрес проходит safeUrl, небезопасные записи отбрасываются.
export function safeSrcset(value: string): string {
  const parts: string[] = [];
  for (const entry of value.split(/,\s+/)) {
    const match = /^(\S+)\s+(\d+w)$/.exec(entry.trim());
    if (!match) continue;
    const url = safeUrl(match[1], '');
    if (url && !url.includes(',') && !url.startsWith('#')) parts.push(`${url} ${match[2]}`);
  }
  return parts.join(', ');
}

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

export type BuilderNavigation = {
  prefix: string;
  preserved: Readonly<Record<string, string>>;
  preview: boolean;
  defaultLocale: string;
};

export type BuilderBlockProps = {
  navigation?: BuilderNavigation;
  props: Record<string, unknown>;
  data?: unknown;
  locale: string;
  assetBase: string;
  layout?: { type: string; class: string; id?: string };
  children?: Snippet;
};

export type BuilderRenderNode = Pick<BuilderBlockProps, 'props' | 'data' | 'navigation'> & {
  type: string;
  // The server provides IDs only for the editor preview.
  id?: string;
  diagnostic?: 'missing-provider' | 'unsupported-version';
  children?: readonly BuilderRenderNode[];
  style?: BuilderStyle;
};

export type BuilderPageData = {
  title: string;
  roots: readonly BuilderRenderNode[];
};

export function formatDate(value: string | Date | null | undefined, locale: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(date);
}

export { composeHead, stripPublicSeoHead, type SeoMetadata } from './head.ts';
export { renderIsland } from './islands.ts';
export type ContactFormData = {
  action: string;
  token: string;
  values?: { name: string; email: string; message: string };
  errors?: Partial<Record<'name' | 'email' | 'message', string>>;
  sent: boolean;
  consent: { text: string; privacyUrl: string };
};

export type ContactCopy = {
  title: string;
  name: string;
  email: string;
  message: string;
  submit: string;
  privacy: string;
  summary: string;
  sent: string;
  nameHint: string;
  emailHint: string;
  messageHint: string;
};

export type TemplateProps = {
  builderPage?: BuilderPageData;
  canvasPreview?: boolean;
  form?: ContactFormData;
  search?: {
    q: string; page: number; perPage: number; total: number;
    items: readonly { title: string; href: string; excerpt: string }[];
  };
  searchError?: { field: 'q' | 'page'; message: string };
  seo?: import('./head.ts').SeoMetadata;
  entry: ContentEntry | null;
  /** Complete entries for themes without paged archive support. */
  entries?: readonly ContentEntry[];
  archive?: {
    items: readonly ArchiveCard[];
    pagination: Pagination;
  };
  taxonomy?: {
    name: string;
    slug: string;
    title: string;
    terms: readonly { name: string; href: string }[];
    items: readonly { title: string; href: string; publishedAt: ContentEntry['publishedAt'] }[];
    pagination: Pagination;
  };
  site: {
    name: string;
    locales: readonly string[];
    defaultLocale: string;
    archiveEnabled?: boolean;
  };
  menus?: { header: readonly { label: string; href: string }[]; footer: readonly { label: string; href: string }[] };
  settings: Record<string, unknown>;
  themeSettings?: ThemeSettingsValues;
  locale: string;
  assetBase: string;
  translations?: readonly TranslationLink[];
  blockVersions?: Record<string, number>;
  navigation?: {
    about?: string;
    previous?: { title: string; href: string };
    next?: { title: string; href: string };
  };
};

export type RenderResult = {
  head: string;
  body: string;
};

export type ThemeRenderer = (
  template: string,
  props: TemplateProps,
) => RenderResult | Promise<RenderResult>;

export type { ColorField, LogoField, ThemeSettingField } from './manifest.ts';
export type ThemeManifest = import('zod').z.infer<typeof import('./manifest.ts').themeManifestSchema>;
export type ThemeLogo = { src: string; width: number; height: number; alt: string };
export type ThemeSettingsValues = Record<string, string | ThemeLogo>;

export type RichTextMark = {
  type: 'bold' | 'italic' | 'link';
  attrs?: { href?: string };
};

export type RichTextNode = {
  type: string;
  text?: string;
  attrs?: { level?: number };
  marks?: RichTextMark[];
  content?: RichTextNode[];
};

// Relative URLs are allowed only within this site, never protocol-relative.
export function safeUrl(value: unknown, fallback = '#'): string {
  if (typeof value !== 'string') return fallback;
  const url = value.trim();
  if (/[\u0000-\u0020\u007f\\]/.test(url)) return fallback;
  if ((url.startsWith('/') && !url.startsWith('//')) || url.startsWith('#')) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : fallback;
  } catch {
    return fallback;
  }
}

// mailto:<address> without whitespace or control characters and with exactly one "@".
const MAILTO = /^mailto:[^\s\u0000-\u001f\u007f@]+@[^\s\u0000-\u001f\u007f@]+$/i;

export function isSafeMailto(value: string): boolean {
  return MAILTO.test(value);
}

// Links inside text: the safeUrl policy plus mailto: addresses.
export function safeLinkUrl(value: unknown, fallback = '#'): string {
  if (typeof value === 'string' && isSafeMailto(value)) return value;
  if (typeof value === 'string' && value !== value.trim()) return fallback;
  return safeUrl(value, fallback);
}

export function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function renderFallbackBlock(block: Block): string {
  return `<section class="block-fallback" data-block-type="${escapeHtml(block.type)}">` +
    `Блок «${escapeHtml(block.type)}» пока не поддерживается темой.</section>`;
}
