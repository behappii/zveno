import type { PublicServices } from '../../../../packages/module-kit/src/index.ts';
import type { ContentEntry, TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import { publicPath } from '../paths.ts';
import { renderCms } from './render.ts';
import type { PostgresPublicContentStore } from './store-postgres.ts';

export async function renderBlogArchive(
  props: TemplateProps,
  theme: PublicServices,
  store: Pick<PostgresPublicContentStore, 'all' | 'archiveTranslations'>,
) {
  const { locales, defaultLocale } = props.site;
  const archive = await store.all(props.locale, 'post');
  const publishedTranslations = archive.length ? await store.archiveTranslations(props.locale, 'post') : [];
  const languages = new Map<string, Set<string>>();
  for (const { group, locale } of publishedTranslations) {
    const available = languages.get(group) ?? new Set<string>();
    available.add(locale);
    languages.set(group, available);
  }
  return renderCms('cms/archive', {
    ...props,
    entries: archive.map((entry) => ({
      ...entry,
      data: {
        ...entry.data,
        availableLocales: locales.filter((locale) => locale === entry.locale || languages.get(entry.translationGroup)?.has(locale))
          .map((locale) => locale.toUpperCase()),
      },
    })),
    translations: locales.map((locale) => ({
      locale,
      label: locale.toUpperCase(),
      href: `${locale === defaultLocale ? '' : `/${locale}`}/blog`,
    })),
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
