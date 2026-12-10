import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resolveInside } from '../static.ts';

// Из /media отдаются только картинки; остальные расширения и временные файлы — 404.
const imageTypes: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
};

export function registerDiskMedia(app: FastifyInstance, root: string): void {
  app.get('/media/*', async (request, reply) => {
    const notFound = () => reply.code(404).send({ error: { code: 'not_found', message: 'Файл не найден' } });
    const requested = (request.params as { '*': string })['*'];
    const path = requested ? resolveInside(root, requested) : null;
    if (!path) return notFound();
    const isLogo = /^theme-logos\/[a-z][a-z0-9-]{0,63}\/[a-z0-9-]+\.svg$/.test(requested);
    const type = isLogo ? 'image/svg+xml' : imageTypes[extname(path).toLowerCase()];
    if (!type) return notFound();
    try {
      if (!(await stat(path)).isFile()) return notFound();
    } catch {
      return notFound();
    }
    const stream = createReadStream(path);
    // Файл мог исчезнуть между stat и открытием: ответ ещё не начат, отдаём 404.
    try {
      await new Promise<void>((resolve, reject) => {
        stream.once('open', () => resolve());
        stream.once('error', reject);
      });
    } catch {
      stream.destroy();
      return notFound();
    }
    if (isLogo) reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .type(type)
      .send(stream);
  });
}
