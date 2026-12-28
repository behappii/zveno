import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ApiError } from '../../module-kit/src/index.ts';
import { requestLogFields } from '../../module-kit/src/logging.ts';

// Сообщения проверки полей показываются человеку в форме.
z.config(z.locales.ru());

type ErrorBody = {
  code: string;
  message: string;
  fields?: Record<string, string>;
  details?: Record<string, unknown>;
};

const body = (error: ErrorBody) => ({ error });

export function handleFrameworkError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  // The router can reject a malformed path before Fastify installs the normal response listeners.
  const status = error.code === 'FST_ERR_BAD_URL' ? 400 : error.code === 'FST_ERR_MAX_PARAM_LENGTH' ? 414 : 500;
  const event = requestLogFields(request, 'request_completed', { status });
  if (status === 500) request.log.error(event);
  else request.log.info(event);
  reply.code(status).send(body(status === 500 ? {
    code: 'internal_error', message: 'Внутренняя ошибка сервера.',
  } : {
    code: 'validation_failed', message: 'Запрос не может быть обработан.',
  }));
}

export function registerErrorHandling(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.code(error.status).send(body({
        code: error.code,
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
        ...(error.details ? { details: error.details } : {}),
      }));
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      const fields: Record<string, string> = {};
      for (const issue of error.validation) {
        const key = issue.instancePath.replace(/^\//, '').replaceAll('/', '.');
        if (key && !(key in fields)) fields[key] = issue.message ?? 'Неверное значение.';
      }
      return reply.code(400).send(body({
        code: 'validation_failed',
        message: 'Проверьте заполнение полей.',
        fields,
      }));
    }
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send(body({
        code: status === 404 ? 'not_found' : 'validation_failed',
        message: 'Запрос не может быть обработан.',
      }));
    }
    request.log.error(requestLogFields(request, 'request_failed', { status: 500 }));
    return reply.code(500).send(body({
      code: 'internal_error',
      message: 'Внутренняя ошибка сервера.',
    }));
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send(body({ code: 'not_found', message: 'Не найдено.' }));
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('Not Found');
  });
}
