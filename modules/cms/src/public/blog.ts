import type { PublicServices } from '@zveno/module-kit';
import type { ContentEntry, TemplateProps } from '@zveno/theme-kit';
import type { ArchiveRequest } from '../entry-extension.ts';
import { publicPath } from '../paths.ts';
import { renderCms } from './render.ts';
import type { PostgresPublicContentStore } from './store-postgres.ts';

export const blogArchivePerPage = 20;

function withLanguages<T extends Pick<ContentEntry, 'locale' | 'data' | 'translationGroup'>>(
  items: readonly T[], published: readonly { group: string; locale: string }[], locales: readonly string[],
) {
  const languages = new Map<string, Set<string>>();
  for (const { group, locale } of published) {
    const available = languages.get(group) ?? new Set<string>();
    available.add(locale);
    languages.set(group, available);
  }
  return items.map((entry) => ({
    ...entry,
    data: {
      ...entry.data,
      availableLocales: locales.filter((locale) => locale === entry.locale || languages.get(entry.translationGroup)?.has(locale))
        .map((locale) => locale.toUpperCase()),
    },
  }));
}

export async function renderBlogArchive(
  props: TemplateProps,
  theme: PublicServices,
  store: Pick<PostgresPublicContentStore, 'all' | 'archiveTranslations' | 'archivePage'>,
  request: ArchiveRequest,
) {
  const { locales, defaultLocale } = props.site;
  const path = (locale: string) => `${locale === defaultLocale ? '' : `/${locale}`}/blog`;
  const translations = locales.map((locale) => ({ locale, label: locale.toUpperCase(), href: path(locale) }));
  if (theme.archiveMode !== 'paged') {
    const entries = await store.all(props.locale, 'post');
    const published = entries.length ? await store.archiveTranslations(props.locale, 'post') : [];
    return renderCms('cms/archive', {
      ...props, translations, entries: withLanguages(entries, published, locales),
    }, theme);
  }

  const raw = request.page;
  if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw))) return null;
  const page = raw === undefined ? 1 : Number(raw);
  const perPage = blogArchivePerPage;
  if (!Number.isSafeInteger((page - 1) * perPage)) return null;
  const result = await store.archivePage({ locale: props.locale, type: 'post', page, perPage });
  const pages = Math.max(1, Math.ceil(result.total / perPage));
  if (page > pages) return null;
  const root = path(props.locale);
  const link = (n: number) => n === 1 ? root : `${root}?page=${n}`;
  const en = props.locale === 'en';
  const siteName = props.settings['site.name'];
  const description = props.settings['site.description'];
  const title = [en ? 'Journal' : 'Журнал', page > 1 && `${en ? 'Page' : 'Страница'} ${page}`,
    typeof siteName === 'string' && siteName || props.site.name].filter(Boolean).join(' · ');
  return renderCms('cms/archive', {
    ...props, translations,
    archive: {
      items: withLanguages(result.items, result.translations, locales),
      pagination: {
        page, perPage, total: result.total, pages,
        ...(page > 1 && { previous: link(page - 1) }),
        ...(page < pages && { next: link(page + 1) }),
      },
    },
    seo: {
      title, description: typeof description === 'string' ? description : '',
      canonical: new URL(link(page), request.origin).href, noindex: false,
      alternates: page === 1 ? translations.map(({ locale, href }) => ({ locale, href: new URL(href, request.origin).href })) : [],
    },
  }, theme);
}

export async function postNavigation(entry: ContentEntry, store: Pick<PostgresPublicContentStore, 'postNeighbours'>, defaultLocale: string) {
  if (entry.type !== 'post') return undefined;
  const posts = await store.postNeighbours(entry);
  if (!posts) return undefined;
  const neighbour = (post?: Pick<ContentEntry, 'title' | 'slug'>) =>
    post ? { title: post.title, href: publicPath({ type: 'post', locale: entry.locale, slug: post.slug }, defaultLocale) } : undefined;
  return { previous: neighbour(posts.previous), next: neighbour(posts.next) };
}
