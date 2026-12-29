import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ApiError, type ModuleAuth, type ReleaseAssets, type SiteConfig } from '@zveno/module-kit';
import { checkAdminDefinition } from '@zveno/module-kit/registry';
import { mimeTypes } from './static.ts';

const header = 'x-zveno-generation';
const sessions = new Set(['/api/auth/login', '/api/auth/logout']);

export function registerGenerationGuard(app: FastifyInstance, generation?: string) {
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url ?? '';
    // A package can be absent after the change. There is then no route pattern.
    if (!route.startsWith('/api/') && !request.url.startsWith('/api/')) return;
    if (generation) reply.header(header, generation);
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const supplied = request.headers[header];
    if (supplied === undefined && sessions.has(route)) return;
    if (supplied !== generation) {
      throw new ApiError(409, 'stale_generation', 'Состав сайта изменился. Перечитайте данные перед сохранением.');
    }
  });
}

function describe(site: SiteConfig, runtime: ReleaseAssets) {
  const modules = site.modules.flatMap(({ name, admin }) => {
    const bundle = runtime.modules.get(name);
    if (!bundle || !!admin !== !!bundle.admin) throw new Error('Missing release metadata: ' + name);
    if (!admin) return [];
    checkAdminDefinition(name, admin);
    const menu = admin.menu.map(({ label, path, permission }) => ({ label, path, permission }));
    const byLength = [...menu].sort((a, b) => b.path.length - a.path.length);
    const pages = admin.pages.map(({ path, standalone }) => {
      const parent = byLength.find(item => path === item.path || path.startsWith(item.path + '/'));
      return { path, standalone, permission: parent?.permission };
    });
    return [{ name, label: admin.group.label, entry: bundle.base + bundle.admin, pages, menu }];
  });
  return { generation: runtime.generation, locale: site.defaultLocale, modules };
}

export function registerReleaseAssets(app: FastifyInstance, site: SiteConfig, runtime: ReleaseAssets, auth: ModuleAuth) {
  const metadata = describe(site, runtime);
  app.get('/api/extensions/runtime', { preHandler: auth.requireUser }, async (_request, reply) =>
    reply.header('Cache-Control', 'no-store').send(metadata));

  const resources = new Map(runtime.previous);
  for (const bundle of runtime.modules.values()) {
    for (const path of bundle.files) {
      if (path.startsWith('assets/') || (bundle.admin && path.startsWith('admin/'))
        || (bundle.islands && path.startsWith('islands/') && path !== bundle.islands)) {
        resources.set(bundle.base + path, join(bundle.directory, path));
      }
    }
  }
  app.get('/_extensions/*', async (request, reply) => {
    const path = resources.get(request.raw.url?.split('?', 1)[0] ?? '');
    if (!path) return reply.callNotFound();
    const suffix = extname(path).toLowerCase();
    if (suffix === '.svg') reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    try {
      return reply.header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .type(mimeTypes[suffix] ?? 'application/octet-stream').send(await readFile(path));
    } catch {
      return reply.callNotFound();
    }
  });
}
