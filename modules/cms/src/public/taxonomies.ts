import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Database } from '@zveno/db';
import type { PublicModuleContext } from '@zveno/module-kit';
import { taxonomies as defaultTaxonomies } from '../content-types.ts';
import { maxTermSlugLength, publicPath, slugPattern, taxonomyPath, type EntryRoutes } from '../paths.ts';
import { entries, revisions, terms } from '../schema.ts';
import { renderCms, sendCmsHtml } from './render.ts';
import { registerLocalizedPublicRoute } from './routes.ts';
import type { ResolveSite } from '../site/service.ts';
import type { TaxonomyDefinition } from '../taxonomies/types.ts';
import { toPublicEntry } from './store.ts';

const perPage = 20;
const publishedRevision = and(eq(revisions.entryId, entries.id), eq(revisions.id, entries.publishedRevisionId));

export function registerTaxonomyRoutes(
  app: FastifyInstance, context: PublicModuleContext, db: Database, store: {
    siteData: ResolveSite; routes?: EntryRoutes; taxonomies?: readonly TaxonomyDefinition[];
  },
) {
  const { locales, defaultLocale } = context.site;
  const activeTypes = store.routes && new Set(store.routes.map(({ name }) => name));
  for (const taxonomy of store.taxonomies ?? defaultTaxonomies) {
    const contentTypes = activeTypes ? taxonomy.contentTypes.filter((type) => activeTypes.has(type)) : taxonomy.contentTypes;
    registerLocalizedPublicRoute(app, {
      // Fastify limits named parameters to 100 characters. Validate the entire suffix here.
      method: 'GET', path: `/${taxonomy.name}/*`, locales, defaultLocale,
      async handler(request, reply, locale) {
        const slug = (request.params as { '*': string })['*'];
        const rawPage = (request.query as { page?: string }).page;
        const page = rawPage === undefined ? 1 : typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? Number(rawPage) : NaN;
        const offset = (page - 1) * perPage;
        const theme = await context.public.forRequest(request);
        const siteData = await store.siteData(locale);
        const props = {
          entry: null, site: context.site,
          settings: siteData.values, menus: siteData.menus, locale, assetBase: theme.assetBase,
        };
        const archive = slug.length <= maxTermSlugLength && slugPattern.test(slug) && page >= 1 && Number.isSafeInteger(offset)
          ? await db.transaction(async (tx) => {
            const [term] = await tx.select().from(terms).where(and(
              eq(terms.taxonomy, taxonomy.name), eq(terms.locale, locale), eq(terms.slug, slug),
            ));
            if (!term) return null;

            const filter = and(
              eq(entries.status, 'published'), eq(entries.locale, locale), inArray(entries.type, contentTypes),
              sql`${revisions.snapshot}->'termIds' @> jsonb_build_array(${term.id}::integer)`,
            );
            const [{ total }] = await tx.select({ total: count() }).from(entries).innerJoin(revisions, publishedRevision).where(filter);
            const pages = Math.max(1, Math.ceil(total / perPage));
            if (page > pages) return null;
            const rows = await tx.select({ entry: entries, snapshot: revisions.snapshot, publishedRevisionAt: revisions.createdAt }).from(entries)
              .innerJoin(revisions, publishedRevision).where(filter)
              .orderBy(desc(entries.publishedAt), desc(entries.id)).limit(perPage).offset(offset);
            const translations = await tx.select().from(terms).where(and(
              eq(terms.taxonomy, taxonomy.name), eq(terms.translationGroup, term.translationGroup),
              inArray(terms.locale, [...locales]),
            )).orderBy(terms.locale);
            return { term, total, pages, rows, translations };
          }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
          : null;

        if (!archive) return sendCmsHtml(reply, locale, await renderCms('cms/404', props, theme), 404);
        const items = archive.rows.map(({ entry, snapshot, publishedRevisionAt }) => toPublicEntry({ ...entry, ...snapshot, status: 'published' }, locales, publishedRevisionAt)!);
        const path = taxonomyPath(archive.term, defaultLocale);
        const pageLink = (number: number) => number === 1 ? path : `${path}?page=${number}`;
        return sendCmsHtml(reply, locale, await renderCms('cms/taxonomy', {
          ...props,
          entries: items,
          translations: archive.translations.map((term) => ({
            locale: term.locale, label: term.locale.toUpperCase(), href: taxonomyPath(term, defaultLocale),
          })),
          taxonomy: {
            name: taxonomy.name, slug, title: archive.term.name, terms: [{ name: archive.term.name, href: path }],
            items: items.map((entry) => ({
              title: entry.title, href: publicPath(entry, defaultLocale, store.routes), publishedAt: entry.publishedAt,
            })),
            pagination: {
              page, perPage, total: archive.total, pages: archive.pages,
              previous: page > 1 ? pageLink(page - 1) : undefined,
              next: page < archive.pages ? pageLink(page + 1) : undefined,
            },
          },
        }, theme));
      },
    });
  }
}
