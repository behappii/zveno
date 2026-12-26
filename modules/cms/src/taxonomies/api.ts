import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MAX_DB_INTEGER, type ModuleAuth } from '../../../../packages/module-kit/src/index.ts';
import { maxTermSlugLength, slugPattern } from '../paths.ts';
import type { createTermService } from './service.ts';

const id = z.number().int().positive().max(MAX_DB_INTEGER);
const params = z.object({ id: z.coerce.number().pipe(id) });
const scope = z.object({ taxonomy: z.string().min(1), locale: z.string().min(1) });
const fields = z.object({
  slug: z.string().min(1).max(maxTermSlugLength).regex(slugPattern),
  name: z.string().trim().min(1).max(300),
  parentId: id.nullable().optional(),
});

export function registerTermsApi(
  app: FastifyInstance,
  auth: ModuleAuth,
  service: ReturnType<typeof createTermService>,
  invalidateHtmlCache?: () => void,
) {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const manage = { onRequest: auth.requirePermission('terms.manage') };
  routes.get('/terms', { onRequest: auth.requirePermission('entries.edit'), schema: { querystring: scope } },
    async (request) => ({ items: await service.list(request.query) }));
  routes.get('/terms/:id', { ...manage, schema: { params } }, async (request) => service.find(request.params.id));
  routes.post('/terms', { ...manage, schema: { body: scope.extend(fields.shape).strict() } }, async (request, reply) => {
    const term = await service.create(request.body);
    invalidateHtmlCache?.();
    return reply.code(201).send(term);
  });
  routes.patch('/terms/:id', { ...manage, schema: { params, body: fields.partial().strict() } }, async (request) => {
    const term = await service.update(request.params.id, request.body);
    invalidateHtmlCache?.();
    return term;
  });
  routes.delete('/terms/:id', { ...manage, schema: { params } }, async (request, reply) => {
    await service.remove(request.params.id);
    invalidateHtmlCache?.();
    return reply.code(204).send();
  });
  routes.post('/terms/:id/translations', { ...manage, schema: { params, body: fields.extend({ locale: scope.shape.locale }).strict() } }, async (request, reply) => {
    const term = await service.translate(request.params.id, request.body);
    invalidateHtmlCache?.();
    return reply.code(201).send(term);
  });
}
