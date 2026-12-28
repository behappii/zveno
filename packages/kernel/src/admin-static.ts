import type { FastifyInstance, FastifyReply } from 'fastify';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { requestLogFields } from '../../module-kit/src/logging.ts';
import { mimeTypes, resolveInside } from './static.ts';

const assetsPrefix = 'assets/';

function secure(reply: FastifyReply, imageSources: readonly string[] = []) {
  const images = ["'self'", ...imageSources].join(' ');
  return reply
    .header('Content-Security-Policy', `default-src 'self'; img-src ${images}; frame-ancestors 'none'; base-uri 'self'`)
    .header('X-Frame-Options', 'DENY')
    .header('X-Content-Type-Options', 'nosniff');
}

// imageSources — внешние источники картинок (хранилище S3); файлы с диска идут с 'self'.
export function registerAdmin(
  app: FastifyInstance,
  adminDir: string,
  options: { imageSources?: readonly string[] } = {},
) {
  const imageSources = options.imageSources ?? [];
  const assetsDir = resolve(adminDir, 'assets');
  const notFound = (reply: FastifyReply) =>
    secure(reply, imageSources).code(404).send({ error: { code: 'not_found', message: 'Не найдено.' } });

  async function shell(reply: FastifyReply) {
    try {
      const html = await readFile(resolve(adminDir, 'index.html'));
      return secure(reply, imageSources)
        .header('Cache-Control', 'no-cache')
        .type(mimeTypes['.html'])
        .send(html);
    } catch {
      reply.log.warn(requestLogFields(reply.request, 'admin_build_missing', { status: 404 }));
      return notFound(reply);
    }
  }

  app.get('/admin', async (_request, reply) => shell(reply));

  app.get('/admin/*', async (request, reply) => {
    const requested = (request.params as { '*': string })['*'];
    if (!requested.startsWith(assetsPrefix)) return shell(reply);

    const path = resolveInside(assetsDir, requested.slice(assetsPrefix.length));
    if (!path || path === assetsDir) return notFound(reply);
    try {
      const content = await readFile(path);
      return secure(reply, imageSources)
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .type(mimeTypes[extname(path)] ?? 'application/octet-stream')
        .send(content);
    } catch {
      return notFound(reply);
    }
  });
}
