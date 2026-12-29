import { fileURLToPath } from 'node:url';
import { postTypes, taxonomies } from './content-types.ts';
import { createEditorialCommands } from './entry-commands.ts';
import type { CmsEntryExtension } from './entry-extension.ts';
import { postNavigation, renderBlogArchive } from './public/blog.ts';
import { registerTaxonomyRoutes } from './public/taxonomies.ts';
import { registerRevisionRoutes } from './revisions-api.ts';
import { registerTermsApi } from './taxonomies/api.ts';
import { createTermService } from './taxonomies/service.ts';
import { PostgresTermStore } from './taxonomies/store-postgres.ts';
import { registerTranslationRoutes } from './translations-api.ts';

const editorComponent = fileURLToPath(new URL('../admin/EditorialEntryPage.svelte', import.meta.url));
const termPage = fileURLToPath(new URL('../admin/TermPage.svelte', import.meta.url));

export const editorial: CmsEntryExtension = {
  contentTypes: postTypes,
  taxonomies,
  registerRoutes(app, context) {
    const commands = createEditorialCommands(context.commands);
    registerRevisionRoutes(app, context, commands);
    registerTranslationRoutes(app, context, commands);
    const terms = createTermService(new PostgresTermStore(context.db), context.profile.locales, context.profile.taxonomies);
    registerTermsApi(app, context.auth, terms, context.invalidateHtmlCache);
  },
  permissions: [
    { name: 'revisions.read', minRole: 'author' },
    { name: 'terms.manage', minRole: 'editor' },
  ],
  editorComponent,
  admin: {
    menu: [
      { label: 'Записи', path: 'entries', permission: 'entries.edit' },
      { label: 'Термины', path: 'terms', permission: 'terms.manage' },
    ],
    pages: [
      { path: 'entries', component: fileURLToPath(new URL('../admin/EntriesPage.svelte', import.meta.url)) },
      { path: 'entries/new', component: editorComponent, standalone: true },
      { path: 'entries/:id', component: editorComponent, standalone: true },
      { path: 'terms', component: fileURLToPath(new URL('../admin/TermsPage.svelte', import.meta.url)) },
      { path: 'terms/new', component: termPage },
      { path: 'terms/:id', component: termPage },
      { path: 'terms/:id/translate', component: termPage },
    ],
  },
  public: { registerRoutes: registerTaxonomyRoutes, archive: renderBlogArchive, navigation: postNavigation },
};
