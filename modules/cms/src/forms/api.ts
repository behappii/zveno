import type { FastifyInstance } from 'fastify';
import { ApiError, type ModuleAuth } from '../../../../packages/module-kit/src/index.ts';
import { requestLogFields } from '../../../../packages/module-kit/src/logging.ts';
import type { createSubmissionAdminService } from './admin-service.ts';

export function registerSubmissionsApi(app: FastifyInstance, auth: ModuleAuth, service: ReturnType<typeof createSubmissionAdminService>) {
  app.register(async (scope) => {
    scope.addHook('onSend', async (_request, reply, payload) => {
      reply.header('Cache-Control', 'no-store');
      return payload;
    });
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof ApiError) {
        return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
      }
      const status = (error as { statusCode?: unknown }).statusCode;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        return reply.code(status).send({ error: { code: 'validation_failed', message: 'Запрос не может быть обработан.' } });
      }
      const code = 'unavailable';
      request.log.error(requestLogFields(request, 'submission_request_failed', { status: 503 }));
      return reply.code(503).send({ error: { code, message: 'Не удалось обработать обращения. Повторите позже.' } });
    });

    const read = { onRequest: auth.requirePermission('forms.read') };
    const manage = { onRequest: auth.requirePermission('forms.manage') };
    scope.get('/', read, async (request) => service.list(request.query));
    scope.get<{ Params: { id: string } }>('/:id', read, async (request) => service.get(request.params.id));
    scope.patch<{ Params: { id: string } }>('/:id', manage, async (request) => service.markRead(request.params.id, request.body));
    scope.delete<{ Params: { id: string } }>('/:id', manage, async (request, reply) => {
      await service.remove(request.params.id);
      return reply.code(204).send();
    });
  }, { prefix: '/submissions' });
}
