import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { actor, idParams } from './api.ts';
import type { EntryRouteContext } from './entry-extension.ts';
import type { createEditorialCommands } from './entry-commands.ts';

const body = z.object({
  locale: z.string().min(1),
  slug: z.string().min(1).max(200),
}).strict();

export function registerTranslationRoutes(app: FastifyInstance, { auth }: EntryRouteContext, commands: ReturnType<typeof createEditorialCommands>) {
  app.withTypeProvider<ZodTypeProvider>().post('/entries/:id/translations', {
    onRequest: auth.requirePermission('entries.edit'),
    schema: { params: idParams, body },
  }, async (request, reply) => {
    const entry = await commands.translate(actor(request), request.params.id, request.body);
    return reply.code(201).send(entry);
  });
}
