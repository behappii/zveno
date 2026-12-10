import { and, asc, count, eq, inArray, or } from 'drizzle-orm';
import type { Database } from '../../../../packages/db/src/index.ts';
import { ApiError } from '../../../../packages/module-kit/src/index.ts';
import { lockEntryWrites } from '../entries/store-postgres.ts';
import { parsePublicPath, publicPath } from '../paths.ts';
import { entries, redirects, revisions } from '../schema.ts';
import { isCanonicalContentPath, resolvePublishedRedirect, type RedirectConfig } from './resolve.ts';

function invalidAddress(): ApiError {
  const message = 'Укажите локальный адрес страницы, например /old-address.';
  return new ApiError(400, 'invalid_redirect_address', message, { fromPath: message });
}

function occupiedAddress(): ApiError {
  const message = 'По этому адресу уже есть страница или редирект.';
  return new ApiError(409, 'redirect_address_in_use', message, { fromPath: message });
}

export function createRedirectAdminService(
  db: Database, config: RedirectConfig, hasPublicRoute: (pathname: string) => boolean,
) {
  function sourcePage(fromPath: string) {
    const source = parsePublicPath(fromPath, config.locales, config.defaultLocale);
    if (!('type' in source) || source.type !== 'page' || !isCanonicalContentPath(fromPath, config)) throw invalidAddress();
    return source;
  }

  return {
    async list({ page, perPage }: { page: number; perPage: number }) {
      const where = and(eq(entries.type, 'page'), inArray(entries.locale, config.locales));
      return db.transaction(async (tx) => {
        const [total] = await tx.select({ count: count() }).from(redirects)
          .innerJoin(entries, eq(entries.id, redirects.entryId)).where(where);
        const items = await tx.select({ fromPath: redirects.fromPath, toPath: redirects.toPath })
          .from(redirects).innerJoin(entries, eq(entries.id, redirects.entryId)).where(where)
          .orderBy(asc(redirects.fromPath)).limit(perPage).offset((page - 1) * perPage);
        return { items, total: total.count, page, perPage };
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    },

    async add({ fromPath, entryId }: { fromPath: string; entryId: number }) {
      const source = sourcePage(fromPath);
      if (hasPublicRoute(fromPath)) throw occupiedAddress();
      return db.transaction(async (tx) => {
        await lockEntryWrites(tx);
        const [target] = await tx.select({
          id: entries.id, type: entries.type, locale: entries.locale, status: entries.status,
          publishedSlug: entries.publishedSlug, snapshot: revisions.snapshot,
        }).from(entries).innerJoin(revisions, and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId)))
          .where(and(eq(entries.id, entryId), eq(entries.type, 'page'), eq(entries.locale, source.locale), eq(entries.status, 'published')));
        if (!target) {
          const message = 'Выберите опубликованную страницу на языке исходного адреса.';
          throw new ApiError(422, 'invalid_redirect_target', message, { entryId: message });
        }

        const [owner] = await tx.select({ id: entries.id }).from(entries).where(and(
          eq(entries.type, source.type), eq(entries.locale, source.locale),
          or(eq(entries.slug, source.slug), eq(entries.publishedSlug, source.slug)),
        )).limit(1);
        if (owner) throw occupiedAddress();

        const slug = target.snapshot.slug;
        const toPath = publicPath({ ...target, slug }, config.defaultLocale);
        if (hasPublicRoute(toPath)) throw occupiedAddress();
        const [existing] = await tx.select({ path: redirects.fromPath }).from(redirects)
          .where(inArray(redirects.fromPath, [fromPath, toPath])).limit(1);
        if (existing) throw occupiedAddress();

        const redirect = { fromPath, toPath, entryId, code: 301 };
        if (!resolvePublishedRedirect(redirect, { ...target, slug }, false, config)) throw invalidAddress();
        await tx.insert(redirects).values(redirect);
        return redirect;
      });
    },

    async remove(fromPath: string) {
      const source = sourcePage(fromPath);
      await db.transaction(async (tx) => {
        await lockEntryWrites(tx);
        const [removed] = await tx.delete(redirects).where(and(
          eq(redirects.fromPath, fromPath),
          inArray(redirects.entryId, tx.select({ id: entries.id }).from(entries)
            .where(and(eq(entries.type, 'page'), eq(entries.locale, source.locale)))),
        )).returning({ fromPath: redirects.fromPath });
        if (!removed) throw new ApiError(404, 'not_found', 'Редирект не найден.');
      });
    },
  };
}
