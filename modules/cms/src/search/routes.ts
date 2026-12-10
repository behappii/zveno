import type { FastifyInstance } from 'fastify';
import type { PublicModuleContext } from '../../../../packages/module-kit/src/index.ts';
import type { TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import type { PostgresPublicContentStore } from '../public/store-postgres.ts';
import { registerLocalizedPublicRoute } from '../public/routes.ts';
import { renderCms, sendCmsHtml } from '../public/render.ts';
import { SearchValidationError, validateSearchQuery, type createSearchService } from './service.ts';

export function registerSearchRoutes(app: FastifyInstance, context: PublicModuleContext,
  service: ReturnType<typeof createSearchService>, publicStore: PostgresPublicContentStore): void {
  const { locales, defaultLocale } = context.site;
  registerLocalizedPublicRoute(app, { method: 'GET', path: '/search', locales, defaultLocale,
    handler: async (request, reply, locale) => {
      reply.header('X-Robots-Tag', 'noindex, follow');
      const ru = locale === 'ru';
      const raw = request.query as { q?: unknown; page?: unknown };
      const q = typeof raw.q === 'string' ? raw.q.trim() : '';
      let page = 1;
      let error: TemplateProps['searchError'];
      try {
        if (raw.q !== undefined && typeof raw.q !== 'string') throw new SearchValidationError('q', 'Repeated query.');
        if (raw.page !== undefined) {
          if (typeof raw.page !== 'string' || !/^\d+$/.test(raw.page)) throw new SearchValidationError('page', 'Invalid page.');
          page = Number(raw.page);
        }
        validateSearchQuery({ locale, q, page, perPage: 20 }, locales);
      } catch (caught) {
        if (!(caught instanceof SearchValidationError)) throw caught;
        const message = caught.field === 'page'
          ? ru ? 'Укажите целый положительный номер страницы.' : 'Enter a positive whole page number.'
          : typeof raw.q !== 'string'
            ? ru ? 'Введите один поисковый запрос.' : 'Enter one search query.'
            : q.includes('\0')
              ? ru ? 'В запросе есть недопустимый символ.' : 'The query contains an invalid character.'
              : ru ? 'Введите не более 200 символов.' : 'Enter no more than 200 characters.';
        error = { field: caught.field, message };
        page = 1;
      }
      const result = error ? { items: [], total: 0 } : await service.search({ locale, q, page, perPage: 20 });
      const theme = await context.public.forRequest(request);
      const siteData = await publicStore.siteData(locale);
      const searchPath = (language: string) => `${language === defaultLocale ? '' : `/${language}`}/search`;
      const rendered = await renderCms('cms/search', {
        entry: null, site: context.site, settings: siteData.values, menus: siteData.menus,
        locale, assetBase: theme.assetBase,
        search: { q, page, perPage: 20, ...result }, searchError: error,
        translations: locales.map((language) => ({ locale: language, label: language.toUpperCase(),
          href: `${searchPath(language)}?${new URLSearchParams({ q })}` })),
      }, theme);
      return sendCmsHtml(reply, locale, rendered, error ? 400 : 200);
    },
  });
}
