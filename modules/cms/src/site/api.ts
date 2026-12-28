import type { FastifyInstance } from 'fastify';
import type { ModuleAuth } from '@zveno/module-kit';
import type { createSiteService } from './service.ts';
export function registerSiteApi(app: FastifyInstance, auth: ModuleAuth, service: ReturnType<typeof createSiteService>) {
  const opts = { onRequest: auth.requirePermission('site.manage') };
  app.get<{ Params: { locale: string } }>('/site/:locale', opts, async (req) => service.get(req.params.locale));
  app.put<{ Params: { locale: string } }>('/site/:locale', opts, async (req) => service.set(req.params.locale, req.body));
  app.put<{ Params: { locale: string } }>('/menus/:locale', opts, async (req) => service.setMenus(req.params.locale, req.body));
}
