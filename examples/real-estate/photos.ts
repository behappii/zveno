import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';

export function registerPropertyPhotos(app: FastifyInstance) {
  for (const name of ['sea', 'park']) {
    const file = new URL(`./images/${name}.jpg`, import.meta.url);
    app.get(`/real-estate/images/${name}.jpg`, async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=86400');
      return reply.type('image/jpeg').send(await readFile(file));
    });
  }
}
