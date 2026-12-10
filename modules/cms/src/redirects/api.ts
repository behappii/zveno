import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MAX_DB_INTEGER, type ModuleAuth } from '../../../../packages/module-kit/src/index.ts';
import type { createRedirectAdminService } from './admin-service.ts';

const address = z.object({ fromPath: z.string().min(1).max(512) }).strict();
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(MAX_DB_INTEGER).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
});

export function registerRedirectsApi(
  app: FastifyInstance,
  auth: ModuleAuth,
  service: ReturnType<typeof createRedirectAdminService>,
  invalidateHtmlCache?: () => void,
) {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const onRequest = auth.requirePermission('redirects.manage');

  routes.get('/redirects', { onRequest, schema: { querystring: pageQuery } }, (request) => service.list(request.query));
  routes.post('/redirects', {
    onRequest,
    schema: { body: address.extend({ entryId: z.number().int().positive().max(MAX_DB_INTEGER) }) },
  }, async (request, reply) => {
    const redirect = await service.add(request.body);
    invalidateHtmlCache?.();
    return reply.code(201).send(redirect);
  });
  routes.delete('/redirects', { onRequest, schema: { querystring: address } }, async (request, reply) => {
    await service.remove(request.query.fromPath);
    invalidateHtmlCache?.();
    return reply.code(204).send();
  });
}
