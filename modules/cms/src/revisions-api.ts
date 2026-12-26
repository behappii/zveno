import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { MAX_DB_INTEGER } from '../../../packages/module-kit/src/index.ts';
import { actor, idParams, listQuery, publicationBody } from './api.ts';
import type { EntryRouteContext } from './entry-extension.ts';
import type { createEditorialCommands } from './entry-commands.ts';

export function registerRevisionRoutes(app: FastifyInstance, context: EntryRouteContext, commands: ReturnType<typeof createEditorialCommands>) {
  const { auth, invalidateHtmlCache } = context;
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const revisionParams = idParams.extend({ revisionId: z.coerce.number().int().positive().max(MAX_DB_INTEGER) });
  const canRead = auth.requirePermission('revisions.read');
  const canEdit = auth.requirePermission('entries.edit');

  routes.get('/entries/:id/revisions', {
    onRequest: canRead,
    schema: { params: idParams, querystring: listQuery.pick({ page: true, perPage: true }) },
  }, async (request) => commands.revisionList(actor(request), request.params.id, request.query));

  routes.get('/entries/:id/revisions/:revisionId', {
    onRequest: canRead,
    schema: { params: revisionParams },
  }, async (request) => commands.revisionGet(actor(request), request.params.id, request.params.revisionId));

  routes.post('/entries/:id/revisions/:revisionId/restore', {
    onRequest: canEdit,
    schema: { params: revisionParams, body: publicationBody },
  }, async (request) => {
    const entry = await commands.restore(actor(request), request.params.id, request.params.revisionId, request.body.expectedUpdatedAt);
    invalidateHtmlCache?.();
    return entry;
  });
}
