import { fileURLToPath } from 'node:url';
import type { Database } from '@zveno/db';
import { defineModule, type ModuleContext } from '@zveno/module-kit';
import { registerSiteUsersPublic, type SiteUsersPublicOptions } from './public.ts';
import { registerSiteUsersRoutes } from './routes.ts';
import { siteUsers, siteUserSessions } from './schema.ts';
import { createSiteUsersService, type SiteUsers } from './service.ts';
import { PostgresSiteUsersStore } from './store-postgres.ts';

export type { SiteUsers, VisitorSession } from './service.ts';
export type { SiteUser } from './store.ts';
export type { VisitorAuthTemplateProps } from './public-view.ts';
export { allowsRecordAction, type RecordAction, type RecordRole } from './access.ts';

function serviceFor(context: ModuleContext) {
  return createSiteUsersService(context, new PostgresSiteUsersStore(context.db as Database, context.now));
}

export function createSiteUsers(context: ModuleContext): SiteUsers {
  const { session, requireMutation, findByEmail } = serviceFor(context);
  return { session, requireMutation, findByEmail };
}

export function createSiteUsersModule(options: SiteUsersPublicOptions = {}) {
  return defineModule({
    name: 'site-users',
    version: '0.1.0',
    publicPrefixes: ['account', 'site-users-assets'],
    schema: { siteUsers, siteUserSessions },
    migrations: [{
      id: 'site-users-0000',
      path: fileURLToPath(new URL('../migrations/0000_site_users.sql', import.meta.url)),
    }],
    registerSite(app, context) {
      registerSiteUsersRoutes(app, context, serviceFor(context));
    },
    public(app, context) {
      registerSiteUsersPublic(app, context, serviceFor(context), options);
    },
    optionalTemplates: {
      auth: fileURLToPath(new URL('../templates/VisitorAuth.svelte', import.meta.url)),
    },
  });
}

export const siteUsersModule = createSiteUsersModule();
