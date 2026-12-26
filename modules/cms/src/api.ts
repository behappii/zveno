import { basicSeoWriteSchema, seoSchema } from './seo/types.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ApiError, MAX_DB_INTEGER } from '../../../packages/module-kit/src/index.ts';
import type { BlockRegistry } from './blocks/registry.ts';
import type { CmsEntryExtension, EntryRouteContext } from './entry-extension.ts';
import { validEditToken } from './entries/mutations.ts';

export const idParams = z.object({
  id: z.coerce.number().int().positive().max(MAX_DB_INTEGER),
});

export const listQuery = z.object({
  locale: z.string().min(1).optional(),
  type: z.string().min(1).optional(),
  status: z.enum(['draft', 'published']).optional(),
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
});

const expectedUpdatedAt = z.string().refine(validEditToken, 'Неверный токен записи.');
export const publicationBody = z.object({ expectedUpdatedAt }).strict();

const title = z.string().trim().min(1).max(300);
const slug = z.string().min(1).max(200);
const data = z.record(z.string(), z.unknown());

// Структуру частей содержимого проверяет сервис, чтобы ошибка пришла одним полем.
const termIds = z.array(z.number().int().positive().max(MAX_DB_INTEGER)).optional();
const createBody = z.object({
  type: z.string().min(1),
  locale: z.string().min(1),
  title,
  slug,
  data: data.default({}),
  blocks: z.array(z.unknown()).optional(),
}).strict();

const updateBody = z.object({
  expectedUpdatedAt,
  title: title.optional(),
  slug: slug.optional(),
  data: data.optional(),
  blocks: z.array(z.unknown()).optional(),
}).strict();

export function actor(request: FastifyRequest) {
  if (!request.user) throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
  return request.user;
}

export function registerCmsApi(
  app: FastifyInstance,
  deps: EntryRouteContext & { blocks: BlockRegistry; textEditor?: boolean; extension?: CmsEntryExtension },
) {
  const { service, auth, blocks, profile, invalidateHtmlCache } = deps;
  const entryFields = {
    seo: (profile.advancedSeo ? seoSchema : basicSeoWriteSchema).optional(),
    termIds: profile.taxonomies.length ? termIds : z.never().optional(),
  };
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // Сессия нужна всему API модуля: базовый хук onRequest срабатывает раньше
  // разбора тела и проверки схемы, поэтому аноним получает 401, а пользователь
  // без права — 403 даже при неверном теле или типе содержимого. Хук ядра,
  // определяющий request.user, объявлен на уровне приложения и идёт раньше.
  // Маршрут без собственной защиты остаётся закрытым для анонима.
  app.addHook('onRequest', auth.requireUser);
  const canEdit = { onRequest: auth.requirePermission('entries.edit') };
  const canPublish = { onRequest: auth.requirePermission('entries.publish') };
  const canDelete = { onRequest: auth.requirePermission('entries.delete') };

  routes.get('/types', async () => ({
    ...(deps.textEditor === false && { postEditor: 'canvas' }),
    locales: profile.locales,
    defaultLocale: profile.defaultLocale,
    types: profile.types,
    taxonomies: profile.taxonomies,
  }));

  routes.get('/blocks', async () => ({ blocks: blocks.describe() }));

  routes.get('/entries', { schema: { querystring: listQuery } }, async (request) => {
    const { q, ...query } = request.query;
    return service.list({ ...query, ...(q ? { q } : {}) });
  });

  routes.get('/entries/:id', { schema: { params: idParams } }, async (request) =>
    service.get(request.params.id));

  routes.post('/entries', { ...canEdit, schema: { body: createBody.extend(entryFields) } }, async (request, reply) => {
    const entry = await service.create(actor(request), request.body);
    return reply.code(201).send(entry);
  });

  routes.patch('/entries/:id', {
    ...canEdit, schema: { params: idParams, body: updateBody.extend(entryFields) },
  }, async (request) => {
    const entry = await service.update(actor(request), request.params.id, request.body);
    invalidateHtmlCache?.();
    return entry;
  });

  routes.post('/entries/:id/publish', { ...canPublish, schema: { params: idParams, body: publicationBody } }, async (request) => {
    const entry = await service.publish(actor(request), request.params.id, request.body);
    invalidateHtmlCache?.();
    return entry;
  });

  routes.post('/entries/:id/unpublish', { ...canPublish, schema: { params: idParams, body: publicationBody } }, async (request) => {
    const entry = await service.unpublish(actor(request), request.params.id, request.body);
    invalidateHtmlCache?.();
    return entry;
  });

  routes.delete('/entries/:id', { ...canDelete, schema: { params: idParams } }, async (request, reply) => {
    await service.remove(actor(request), request.params.id);
    invalidateHtmlCache?.();
    return reply.code(204).send();
  });

  deps.extension?.registerRoutes(app, deps);
}
