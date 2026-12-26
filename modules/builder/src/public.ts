import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Catalog } from '../../../packages/block-kit/src/catalog.ts';
import { MAX_BUILDER_DOCUMENT_BYTES } from '../../../packages/block-kit/src/document.ts';
import { ApiError, MAX_DB_INTEGER, type PublicModuleContext } from '../../../packages/module-kit/src/index.ts';
import { escapeHtml } from '../../../packages/theme-kit/src/index.ts';
import { builderTitle, requireValidBuilderDocument } from './api.ts';
import { renderDocument, type RenderInput } from './render.ts';
import { missingDocument, type BuilderStore } from './store.ts';
import { documentCatalog, sampleSlug, type Targets } from './targets.ts';

const previewParams = z.object({
  id: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().positive().max(MAX_DB_INTEGER)),
});
const previewBody = z.strictObject({ title: builderTitle, document: z.unknown(), slug: sampleSlug.optional() });

export async function registerBuilderPublic(
  app: FastifyInstance, context: PublicModuleContext, store: BuilderStore, catalog: Catalog, targets: Targets,
): Promise<void> {
  const { site, media, auth } = context;
  async function renderPage(
    request: FastifyRequest, page: Pick<RenderInput, 'title' | 'document' | 'locale' | 'target'>, mode: RenderInput['mode'],
  ) {
    const [theme, settings] = await Promise.all([
      context.public.forRequest(request),
      context.settings.getMany(['site.name', 'site.description'], page.locale),
    ]);
    const { head, body } = await renderDocument({ ...page, theme, settings, mode, catalog, media, site, query: request.query });
    return `<!doctype html><html lang="${escapeHtml(page.locale)}"><head>${head}</head><body>${body}</body></html>`;
  }

  app.get<{ Params: { locale: string; slug: string } }>('/pages/:locale/:slug', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { locale, slug } = request.params;
    if (!site.locales.includes(locale)) return reply.callNotFound();
    const record = await store.published('page', slug, locale);
    if (!record) return reply.callNotFound();
    return reply.type('text/html; charset=utf-8').send(await renderPage(request, record, 'public'));
  });

  for (const [key, provider] of targets) {
    const paths = [provider.path];
    if (site.locales.length > 1) paths.push('/:locale' + provider.path);
    for (const path of paths) {
      app.get<{ Params: { locale?: string; slug: string } }>(path, async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const { slug, locale = site.defaultLocale } = request.params;
        if (request.params.locale === site.defaultLocale || !site.locales.includes(locale)
          || !sampleSlug.safeParse(slug).success) return reply.callNotFound();
        const template = await store.published('template', key, locale);
        if (!template) return reply.callNotFound();
        const record = await provider.resolve({ slug, locale });
        if (!record) return reply.callNotFound();
        const page = { ...template, target: { key, record } };
        return reply.type('text/html; charset=utf-8').send(await renderPage(request, page, 'public'));
      });
    }
  }

  app.withTypeProvider<ZodTypeProvider>().post('/api/builder/documents/:id/preview', {
    onRequest: auth.requirePermission('builder.edit'),
    onSend: async (_request, reply, payload) => {
      reply.header('Cache-Control', 'private, no-store');
      return payload;
    },
    bodyLimit: MAX_BUILDER_DOCUMENT_BYTES,
    schema: { params: previewParams, body: previewBody },
  }, async (request) => {
    const record = await store.get(request.params.id);
    if (!record || !site.locales.includes(record.locale)) throw missingDocument();
    const { locale, key, kind } = record;
    const { document, title, slug } = request.body;
    const provider = kind === 'template' ? targets.get(key) : undefined;
    if (kind === 'template' && !provider) throw missingDocument();
    if (Boolean(provider) !== Boolean(slug)) {
      throw new ApiError(400, 'validation_failed', 'Проверьте выбор объекта для предпросмотра.');
    }
    requireValidBuilderDocument(document, documentCatalog(catalog, record), record.document);
    const page: Pick<RenderInput, 'title' | 'document' | 'locale' | 'target'> = { document, title, locale };
    if (provider && slug) {
      const sample = await provider.resolve({ slug, locale });
      if (!sample) throw new ApiError(404, 'not_found', 'Объект недоступен. Выберите другой или обновите список.');
      page.target = { key, record: sample };
    }
    return { html: await renderPage(request, page, 'preview') };
  });
}
