import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sanitizeSvg } from './svg.ts';
import type { Storage } from '../storage/storage.ts';
import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, type ModuleAuth } from '@zveno/module-kit';
import { requestLogFields } from '@zveno/module-kit/logging';
import { themeNameSchema } from '@zveno/theme-kit/manifest';
import { defaultArchiveLimits } from './archive.ts';
import type { ThemeHost } from './host.ts';

type Target = { name: string; version: string };

function logCodeChange(request: FastifyRequest, status: number, target?: Target, sha256?: string) {
  request.log.info(requestLogFields(request, 'theme.code', {
    action: request.method === 'POST' ? 'install' : 'remove', status, actorId: request.user?.id ?? null,
    result: status === 401 || status === 403 ? 'denied' : status >= 400 ? 'failure' : 'success',
    theme: target?.name ?? null, version: target?.version ?? null, sha256: sha256 ?? null,
  }));
}

export async function registerThemeRoutes(app: FastifyInstance, deps: { host: ThemeHost; auth: ModuleAuth; maxBytes?: number; storage: Storage }) {
  await app.register(async (scope) => {
    scope.addHook('onRequest', deps.auth.requirePermission('themes.manage'));
    await scope.register(multipart, { limits: { fileSize: deps.maxBytes ?? defaultArchiveLimits.maxArchiveBytes, files: 1, fields: 0, parts: 1 } });
    const started = new WeakSet<FastifyRequest>();
    const codeChange = {
      onRequest: [deps.auth.requirePermission('themes.install'), async () => deps.host.assertMutable()],
      async onResponse(request: FastifyRequest, reply: FastifyReply) {
        // Authentication, authorization and input parsing can reject a request before the host runs.
        if (!started.has(request)) logCodeChange(request, reply.statusCode);
      },
    };
    async function reauthorize(request: FastifyRequest) {
      const current = await deps.auth.sessionUser(request).catch(() => {
        // A storage error can contain private query parameters. Never pass it
        // on as a theme archive validation error.
        throw new ApiError(503, 'unavailable', 'Не удалось проверить сессию. Повторите попытку.');
      });
      if (!current) throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
      if (current.id !== request.user?.id || !current.permissions.includes('themes.install')) {
        throw new ApiError(403, 'forbidden', 'Недостаточно прав для этого действия.');
      }
    }
    async function runChange<T>(request: FastifyRequest, status: 201 | 204, run: (report: (target: Target) => void) => Promise<T>, sha256?: string) {
      // The client may disconnect while the host is changing the files and registry.
      started.add(request);
      let target: Target | undefined;
      let result: T;
      try {
        result = await run(({ name, version }) => { target = { name, version }; });
      } catch (error) {
        logCodeChange(request, error instanceof ApiError ? error.status : 500, target, sha256);
        throw error;
      }
      logCodeChange(request, status, target, sha256);
      return result;
    }
    scope.get('/', async () => ({ themes: await deps.host.list(), pinned: deps.host.pinned }));
    scope.post('/', codeChange, async (request, reply) => {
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
      const archive = buffer;
      const sha256 = createHash('sha256').update(archive).digest('hex');
      const theme = await runChange(request, 201, report =>
        deps.host.install(archive, report, () => reauthorize(request)), sha256);
      return reply.code(201).send({ theme });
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
    scope.delete('/:name', codeChange, async (request, reply) => {
      await runChange(request, 204, report =>
        deps.host.remove(nameOf(request.params), report, () => reauthorize(request)));
      return reply.code(204).send();
    });
  }, { prefix: '/api/themes' });
}
