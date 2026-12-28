import { logFields } from '@zveno/module-kit/logging';
import { isReservedPageSlug, parsePublicPath, publicPath, slugPattern, type EntryRoutes } from '../paths.ts';
import type { RedirectRecord, ResolvedRedirect } from './store.ts';

export type RedirectConfig = { locales: readonly string[]; defaultLocale: string; routes?: EntryRoutes };
export type RedirectLogger = { error(obj: object, msg: string): void };

export function isCanonicalContentPath(path: string, config: RedirectConfig): boolean {
  // Round-tripping excludes origins, queries, encoding, duplicate separators and
  // aliases such as /home or an explicit prefix for the default locale.
  const route = parsePublicPath(path, config.locales, config.defaultLocale, config.routes);
  if ('reserved' in route || 'notFound' in route || 'archive' in route) return false;
  return slugPattern.test(route.slug)
    && (route.type !== 'page' || !isReservedPageSlug(route.slug, config.locales))
    && publicPath(route, config.defaultLocale, config.routes) === path;
}

export function resolvePublishedRedirect(
  redirect: RedirectRecord,
  target: { id: number; type: string; locale: string; slug: string; publishedSlug: string | null; status: string } | null,
  targetIsRedirect: boolean,
  config: RedirectConfig,
  log?: RedirectLogger,
): ResolvedRedirect | null {
  const source = parsePublicPath(redirect.fromPath, config.locales, config.defaultLocale, config.routes);
  if (redirect.code !== 301 || !target || target.id !== redirect.entryId || target.status !== 'published'
    || !('type' in source) || source.type !== target.type || source.locale !== target.locale
    || !config.locales.includes(target.locale) || target.publishedSlug !== target.slug
    || !isCanonicalContentPath(redirect.fromPath, config) || !isCanonicalContentPath(redirect.toPath, config)
    || redirect.fromPath === redirect.toPath || targetIsRedirect
    || publicPath(target, config.defaultLocale, config.routes) !== redirect.toPath) {
    log?.error(logFields('cms_redirect_rejected'), 'CMS redirect rejected: invalid published target or path');
    return null;
  }
  return { location: redirect.toPath, code: 301 };
}
