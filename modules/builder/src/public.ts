import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Catalog } from '../../../packages/block-kit/src/catalog.ts';
import { MAX_BUILDER_DOCUMENT_BYTES } from '../../../packages/block-kit/src/document.ts';
import { MAX_DB_INTEGER, type PublicModuleContext } from '../../../packages/module-kit/src/index.ts';
import { escapeHtml } from '../../../packages/theme-kit/src/index.ts';
import { builderTitle, requireValidBuilderDocument } from './api.ts';
import { renderDocument, type RenderInput } from './render.ts';
import { missingDocument, type BuilderStore } from './store.ts';

const previewParams = z.object({
  id: z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().positive().max(MAX_DB_INTEGER)),
});
const previewBody = z.strictObject({ title: builderTitle, document: z.unknown() });

export async function registerBuilderPublic(
  app: FastifyInstance, context: PublicModuleContext, store: BuilderStore, catalog: Catalog,
): Promise<void> {
  const { site, media, auth } = context;
  async function renderPage(
    request: FastifyRequest, page: Pick<RenderInput, 'title' | 'document' | 'locale'>, mode: RenderInput['mode'],
  ) {
    const [theme, settings] = await Promise.all([
      context.public.forRequest(request),
      context.settings.getMany(['site.name', 'site.description'], page.locale),
    ]);
    const { head, body } = await renderDocument({ ...page, theme, settings, mode, catalog, media, site });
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
    if (record?.kind !== 'page' || !site.locales.includes(record.locale)) throw missingDocument();
    const { document, title } = request.body;
    requireValidBuilderDocument(document, catalog, record.document);
    return { html: await renderPage(request, { document, title, locale: record.locale }, 'preview') };
  });
}
