import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ApiError, MAX_DB_INTEGER, type ModuleAuth } from '../../../module-kit/src/index.ts';
import { requestLogFields } from '../../../module-kit/src/logging.ts';
import { UnsupportedImage } from './process.ts';
import { cleanFileName, type MediaService } from './service.ts';

const idParams = z.object({ id: z.coerce.number().int().positive().max(MAX_DB_INTEGER) });
const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(24),
});
const maxPreviewIds = 100;
const previewId = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(z.number().max(MAX_DB_INTEGER));
const previewsQuery = z.strictObject({
  ids: z.string()
    .transform((ids) => ids.split(',', maxPreviewIds + 1))
    .pipe(z.array(previewId).min(1).max(maxPreviewIds)),
});
const altBody = z.object({ alt: z.record(z.string(), z.string()) }).strict();

type Failure = { name: string; message: string; tooLarge: boolean };

// До 1 МБ — в килобайтах, дальше в мегабайтах с одним знаком после запятой.
function formatLimit(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.floor(bytes / 1024))} КБ`;
  const megabytes = Math.floor((bytes / (1024 * 1024)) * 10) / 10;
  return `${megabytes.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} МБ`;
}

function actor(request: { user: { id: number; permissions: readonly string[] } | null }) {
  if (!request.user) throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
  return request.user;
}

export async function registerMediaRoutes(
  app: FastifyInstance,
  deps: { service: MediaService; auth: ModuleAuth; maxBytes: number },
) {
  const { service, auth, maxBytes } = deps;
  const tooLargeMessage = `Файл больше ${formatLimit(maxBytes)}.`;

  await app.register(async (scope) => {
    await scope.register(multipart, {
      limits: { fileSize: maxBytes, files: 20, fields: 0, parts: 20 },
    });
    // Сессия нужна всему API медиатеки и проверяется до разбора тела запроса.
    scope.addHook('onRequest', auth.requireUser);
    const routes = scope.withTypeProvider<ZodTypeProvider>();

    routes.post('/', { onRequest: auth.requirePermission('media.upload') }, async (request, reply) => {
      const user = actor(request);
      const created: unknown[] = [];
      const failed: Failure[] = [];
      let storageFailed = false;
      // Итог без созданных файлов — в формате ошибок плюс списки по файлам.
      const reject = (status: number, code: string, message: string) => reply.code(status).send({
        error: { code, message, details: { failed: failed.map(({ name, message: text }) => ({ name, message: text })) } },
        created: [],
        failed: failed.map(({ name, message: text }) => ({ name, message: text })),
      });
      if (!request.isMultipart()) {
        return reject(400, 'validation_failed', 'Ожидается загрузка файлов (multipart/form-data).');
      }
      const limitMessages: Record<string, string> = {
        FST_FILES_LIMIT: 'В запросе больше 20 файлов.',
        FST_PARTS_LIMIT: 'В запросе больше 20 файлов.',
        FST_FIELDS_LIMIT: 'Лишние поля в запросе не принимаются.',
      };
      try {
        for await (const part of request.files()) {
          const name = cleanFileName(part.filename);
          try {
            const buffer = await part.toBuffer();
            created.push(await service.upload(user, { name, buffer }));
          } catch (error) {
            const code = (error as { code?: unknown }).code;
            if (code === 'FST_REQ_FILE_TOO_LARGE') {
              failed.push({ name, message: tooLargeMessage, tooLarge: true });
            } else if (error instanceof UnsupportedImage) {
              failed.push({ name, message: error.message, tooLarge: false });
            } else if (typeof code === 'string' && code in limitMessages) {
              throw error;
            } else {
              // Хранилище или база недоступны: остальные файлы не пробуем.
              request.log.error(requestLogFields(request, 'media_upload_failed', { status: created.length > 0 ? 201 : 500 }));
              failed.push({ name, message: 'Не удалось сохранить файл. Повторите позже.', tooLarge: false });
              storageFailed = true;
              break;
            }
          }
        }
      } catch (error) {
        // Парсер повторно сообщает о превышении размера по окончании разбора,
        // хотя этот файл уже записан в failed; лимиты запроса возвращаются
        // вместе с уже созданными файлами; остальные ошибки не скрываем.
        const code = String((error as { code?: unknown }).code);
        if (code === 'FST_REQ_FILE_TOO_LARGE' && failed.some((item) => item.tooLarge)) {
          // уже учтено
        } else if (code in limitMessages) {
          failed.push({ name: '', message: limitMessages[code]!, tooLarge: false });
        } else {
          throw error;
        }
      }
      if (created.length > 0) {
        return reply.code(201).send({ created, failed: failed.map(({ name, message }) => ({ name, message })) });
      }
      if (storageFailed) return reject(500, 'internal_error', 'Не удалось сохранить файлы. Повторите позже.');
      if (failed.length === 0) return reject(400, 'validation_failed', 'Выберите файлы для загрузки.');
      if (failed.every((item) => item.tooLarge)) return reject(413, 'payload_too_large', tooLargeMessage);
      return reject(400, 'validation_failed', 'Файлы не загружены.');
    });

    routes.get('/', { schema: { querystring: listQuery } }, async (request) => {
      return service.list(request.query);
    });

    routes.get('/previews', { schema: { querystring: previewsQuery } }, async (request) => {
      return service.previews(request.query.ids);
    });

    routes.get('/:id', { schema: { params: idParams } }, async (request) => {
      return service.get(request.params.id, actor(request));
    });

    routes.patch('/:id', {
      // media.edit начинается с editor, а автор правит alt своих файлов: право и
      // владение проверяет сервис, поэтому здесь достаточно сессии.
      schema: { params: idParams, body: altBody },
    }, async (request) => {
      return service.updateAlt(actor(request), request.params.id, request.body.alt);
    });

    routes.delete('/:id', {
      onRequest: auth.requirePermission('media.delete'),
      schema: { params: idParams },
    }, async (request, reply) => {
      await service.remove(request.params.id, actor(request));
      return reply.code(204).send();
    });
  }, { prefix: '/api/media' });
}
