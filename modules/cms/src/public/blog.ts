import type { PublicServices } from '../../../../packages/module-kit/src/index.ts';
import type { ContentEntry, TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import { publicPath } from '../paths.ts';
import { renderCms } from './render.ts';
import type { PostgresPublicContentStore } from './store-postgres.ts';

export async function renderBlogArchive(
  props: TemplateProps,
  theme: PublicServices,
  store: Pick<PostgresPublicContentStore, 'all' | 'translationLocales'>,
) {
  const { locales, defaultLocale } = props.site;
  const archive = await store.all(props.locale, 'post');
  const publishedTranslations = await store.translationLocales(archive.map((entry) => entry.translationGroup));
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
        availableLocales: locales.filter((locale) => languages.get(entry.translationGroup)?.has(locale))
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

export async function postNavigation(entry: ContentEntry, store: Pick<PostgresPublicContentStore, 'all'>, defaultLocale: string) {
  if (entry.type !== 'post') return undefined;
  const posts = await store.all(entry.locale, 'post');
  const index = posts.findIndex((post) => post.slug === entry.slug);
  if (index < 0) return undefined;
  const neighbour = (post: ContentEntry | undefined) =>
    post ? { title: post.title, href: publicPath(post, defaultLocale) } : undefined;
  return { previous: neighbour(posts[index + 1]), next: neighbour(posts[index - 1]) };
}
