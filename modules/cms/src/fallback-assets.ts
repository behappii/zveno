import { onestFonts } from '@zveno/design';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';

const assets = new Map<string, { url: URL; type: string }>([
  ['zveno.css', { url: new URL(import.meta.resolve('@zveno/design/system/zveno.css')), type: 'text/css; charset=utf-8' }],
  ['contact.css', { url: new URL('../assets/contact.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['canvas.css', { url: new URL(import.meta.resolve('@zveno/block-kit/canvas.css')), type: 'text/css; charset=utf-8' }],
  ['tokens.css', { url: new URL(import.meta.resolve('@zveno/design/system/tokens.css')), type: 'text/css; charset=utf-8' }],
  ['search.css', { url: new URL('../assets/search.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['fallback.css', { url: new URL('../assets/fallback.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['fonts.css', { url: new URL(import.meta.resolve('@zveno/design/fonts.css')), type: 'text/css; charset=utf-8' }],
]);
for (const { file, url } of onestFonts) {
  assets.set(file, { url, type: 'font/woff2' });
}

// Exact decoded names only: no path concatenation or source-directory exposure.
export function registerCmsFallbackAssets(app: FastifyInstance): void {
  app.get('/cms-assets/*', async (request, reply) => {
    const name = (request.params as { '*': string })['*'];
    const asset = assets.get(name);
    if (!asset) return reply.callNotFound();
    const content = await readFile(asset.url);
    return reply.type(asset.type).send(name === 'zveno.css' ? content.toString('utf8').replace(/@import\s+(?:url\([^)]*\)|[^;]+)\s*;/gi, '') : content);
  });
}
