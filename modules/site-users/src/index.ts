import { fileURLToPath } from 'node:url';
import { createSiteUsersModule as createServerModule } from './module.ts';
import type { SiteUsersPublicOptions } from './public.ts';

export { createSiteUsers } from './module.ts';
export type { SiteUsers, VisitorSession } from './service.ts';
export type { SiteUser } from './store.ts';
export type { VisitorAuthTemplateProps } from './public-view.ts';
export { allowsRecordAction, type RecordAction, type RecordRole } from './access.ts';

export function createSiteUsersModule(options: SiteUsersPublicOptions = {}) {
  return {
    ...createServerModule(options),
    optionalTemplates: { auth: fileURLToPath(new URL('../templates/VisitorAuth.svelte', import.meta.url)) },
  };
}

export const siteUsersModule = createSiteUsersModule();
