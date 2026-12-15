import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sanitizeSvg } from './svg.ts';
import type { Storage } from '../storage/storage.ts';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { ApiError, type ModuleAuth } from '../../../module-kit/src/index.ts';
import { themeNameSchema } from '../../../theme-kit/src/manifest.ts';
import { defaultArchiveLimits } from './archive.ts';
import type { ThemeHost } from './host.ts';

export async function registerThemeRoutes(app: FastifyInstance, deps: { host: ThemeHost; auth: ModuleAuth; maxBytes?: number; storage: Storage }) {
  await app.register(async (scope) => {
    scope.addHook('onRequest', deps.auth.requirePermission('themes.manage'));
    await scope.register(multipart, { limits: { fileSize: deps.maxBytes ?? defaultArchiveLimits.maxArchiveBytes, files: 1, fields: 0, parts: 1 } });
    scope.get('/', async () => ({ themes: await deps.host.list() }));
    scope.post('/', { onRequest: async () => deps.host.assertMutable() }, async (request, reply) => {
      if (!request.isMultipart()) throw new ApiError(400, 'validation_failed', 'Выберите zip-архив темы');
      let buffer: Buffer | undefined;
      try {
        for await (const part of request.parts()) {
          if (part.type !== 'file' || part.fieldname !== 'file') throw new ApiError(400, 'validation_failed', 'Выберите zip-архив темы');
          buffer = await part.toBuffer();
          if (part.file.truncated) throw new ApiError(413, 'payload_too_large', 'Архив больше 50 МБ');
        }
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new ApiError(413, 'payload_too_large', 'Архив больше 50 МБ');
        throw error;
      }
      if (!buffer) throw new ApiError(400, 'validation_failed', 'Выберите zip-архив темы');
      return reply.code(201).send({ theme: await deps.host.install(buffer) });
    });
    const nameOf = (params: unknown) => {
      const result = themeNameSchema.safeParse((params as { name?: unknown }).name);
      if (!result.success) throw new ApiError(404, 'not_found', 'Тема не найдена');
      return result.data;
    };
    scope.get('/:name/settings', async (request) => deps.host.getSettings(nameOf(request.params)));
    scope.put('/:name/settings', async (request) => {
      const body = request.body as { values?: unknown } | null;
      return deps.host.saveSettings(nameOf(request.params), body?.values);
    });
    scope.post('/:name/logo', async (request, reply) => {
      const name = nameOf(request.params);
      if (!deps.host.loaded(name)) throw new ApiError(404, 'not_found', 'Тема не найдена');
      if (!request.isMultipart()) throw new ApiError(400, 'validation_failed', 'Выберите SVG-логотип');
      let input: Buffer | undefined;
      try {
        for await (const part of request.parts({ limits: { fileSize: 262_144, files: 1, fields: 0, parts: 1 } })) {
          if (part.type !== 'file' || part.fieldname !== 'file') throw new ApiError(400, 'validation_failed', 'Выберите SVG-логотип');
          input = await part.toBuffer();
          if (part.file.truncated) throw new ApiError(413, 'payload_too_large', 'SVG больше 256 КБ');
        }
      } catch (error) {
        if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new ApiError(413, 'payload_too_large', 'SVG больше 256 КБ');
        throw error;
      }
      if (!input) throw new ApiError(400, 'validation_failed', 'Выберите SVG-логотип');
      let cleaned;
      try { cleaned = sanitizeSvg(input); }
      catch (error) { throw new ApiError(400, 'validation_failed', error instanceof Error ? error.message : 'Неверный SVG'); }
      const key = `theme-logos/${name}/${randomUUID()}.svg`;
      await deps.storage.put(key, Readable.from([cleaned.svg]), { contentType: 'image/svg+xml' });
      try { await deps.host.registerPendingLogo(name, key); }
      catch (error) { await deps.storage.delete(key); throw error; }
      return reply.code(201).send({ logo: { kind: 'svg', key, width: cleaned.width, height: cleaned.height }, url: deps.storage.publicUrl(key) });
    });
    scope.post('/:name/activate', { onRequest: async () => deps.host.assertMutable() }, async (request) => {
      const name = nameOf(request.params);
      await deps.host.activate(name);
      return { theme: (await deps.host.list()).find((theme) => theme.name === name) };
    });
    scope.delete('/:name', { onRequest: async () => deps.host.assertMutable() }, async (request, reply) => {
      await deps.host.remove(nameOf(request.params));
      return reply.code(204).send();
    });
  }, { prefix: '/api/themes' });
}
