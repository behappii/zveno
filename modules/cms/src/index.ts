import { isDeepStrictEqual } from 'node:util';
import { describeCatalog } from '@zveno/block-kit/catalog';
import { createFormService } from './forms/service.ts';
import { PostgresFormSubmissionStore } from './forms/store-postgres.ts';
import { registerContactRoutes, validateContactConfig } from './forms/routes.ts';
import { createSubmissionAdminService } from './forms/admin-service.ts';
import { registerSubmissionsApi } from './forms/api.ts';
import type { ContactConsent, SubmissionAdminStore } from './forms/types.ts';
import { registerSiteApi } from './site/api.ts';
import { createSiteService } from './site/service.ts';
import { createCmsMaintenance } from './maintenance.ts';
import { PostgresSiteEntryReader } from './site/store-postgres.ts';
import { adminEntryPath, adminEntrySection, cmsServicePrefixes, entryPrefix, isReservedPageSlug, reservedTaxonomies } from './paths.ts';
import { fileURLToPath } from 'node:url';
import type { Database } from '@zveno/db';
import { defineModule, requestLogFields, type ModuleContext, type SiteContext } from '@zveno/module-kit';
import { registerCmsApi } from './api.ts';
import { entryTypes, type CmsContentProfile, type CmsEntryExtension } from './entry-extension.ts';
import { editorial } from './editorial.ts';
import type { BlockDefinition } from './blocks/define.ts';
import { cmsBlocks } from './blocks/definitions.ts';
import { cmsBlockAliases } from './blocks/aliases.ts';
import { BlockMigrationError, createBlockRegistry } from './blocks/registry.ts';
import { richTextSchema } from './blocks/rich-text.ts';
import { pageTypes } from './config.ts';
import { createEntryOperations } from './entries/service.ts';
import { PostgresEntryStore } from './entries/store-postgres.ts';
import type { EntryStore } from './entries/store.ts';
import { registerPublicRoutes } from './public.ts';
import { registerCanvasPreview, registerDraftPreview } from './revisions/preview.ts';
import { createRedirectAdminService } from './redirects/admin-service.ts';
import { registerRedirectsApi } from './redirects/api.ts';
import { entries, terms, revisions, entryTerms, redirects, entrySearch, formSubmissions, formSubmissionNonces } from './schema.ts';
import { createCmsTemplateSamples } from './template-samples.ts';

export { parsePublicPath, publicPath } from './paths.ts';
export { editorial } from './editorial.ts';
export { defineType, type ContentTypeDefinition } from './types.ts';
export type { CmsEntryExtension } from './entry-extension.ts';

export type CmsModuleOptions = {
  entryStore?: EntryStore;
  submissionStore?: SubmissionAdminStore;
  blocks?: readonly BlockDefinition[];
  contact?: { enabled: true; consent: ContactConsent };
  entryExtension?: CmsEntryExtension;
};

export function createCmsModule(options: CmsModuleOptions = {}) {
  const extension = options.entryExtension ?? editorial;
  const contentTypes = entryTypes([...pageTypes, ...extension.contentTypes], extension.taxonomies);
  const extraTypes = contentTypes.filter(({ name }) => name !== 'page' && name !== 'post');
  const taxonomies = extension.taxonomies.map(({ name }) => name);
  const publicPrefixes = [
    'blog', ...cmsServicePrefixes, ...taxonomies, ...extraTypes.map(entryPrefix),
    ...reservedTaxonomies.filter(name => !taxonomies.includes(name)),
  ];
  const profileFor = ({ locales, defaultLocale }: SiteContext): CmsContentProfile => ({
    locales,
    defaultLocale,
    types: contentTypes,
    taxonomies: extension.taxonomies,
    advancedSeo: true,
  });
  const blocks = createBlockRegistry(options.blocks ?? cmsBlocks, { richText: richTextSchema });
  // The text editor writes these two built-in schemas. A custom catalog can
  // still be edited on the canvas without manufacturing unsupported blocks.
  const textEditor = cmsBlocks.filter(({ name }) => name === 'rich-text' || name === 'image')
    .every(standard => blocks.list().some(block => block.name === standard.name
      && block.version === standard.version && isDeepStrictEqual(block.fields, standard.fields)));
  const components = {
    hero: fileURLToPath(new URL('../blocks/Hero.svelte', import.meta.url)),
    'rich-text': fileURLToPath(new URL('../blocks/RichText.svelte', import.meta.url)),
    image: fileURLToPath(new URL('../blocks/Image.svelte', import.meta.url)),
    cta: fileURLToPath(new URL('../blocks/Cta.svelte', import.meta.url)),
    cards: fileURLToPath(new URL('../blocks/Cards.svelte', import.meta.url)),
    code: fileURLToPath(new URL('../blocks/Code.svelte', import.meta.url)),
  } satisfies Record<typeof cmsBlockAliases[keyof typeof cmsBlockAliases], string>;
  const { editorComponent } = extension;
  const standalone = editorComponent === editorial.editorComponent;
  const lists = fileURLToPath(new URL('../admin/EntriesPage.svelte', import.meta.url));
  const extraSections = extraTypes.map(({ name, label }) => ({ path: adminEntrySection(name), label }));
  const extraPages = extraSections.flatMap(({ path }) => [
    { path, component: lists },
    { path: path + '/new', component: editorComponent, standalone },
    { path: path + '/:id', component: editorComponent, standalone },
  ]).filter(page => !extension.admin.pages.some(own => own.path === page.path));
  const usesCanvas = standalone || extension.admin.pages.some(page => page.component === editorial.editorComponent);
  const { entryStore } = options;
  // Public routes and admin operations share only a counter, never site XML.
  let sitemapVersion = 0;
  const storeFor = (context: ModuleContext) =>
    entryStore ?? new PostgresEntryStore(context.db as Database);
  const siteFor = (context: ModuleContext, profile: CmsContentProfile) => createSiteService({
    settings: context.settings,
    entries: new PostgresSiteEntryReader(context.db as Database, profile.types.map(({ name }) => name)),
    locales: profile.locales,
    defaultLocale: profile.defaultLocale,
    routes: profile.types,
  });
  const cms = defineModule({
    name: 'cms',
    version: '0.1.0',
    publicPrefixes,
    maintenance: createCmsMaintenance(profileFor, extraTypes.length > 0),
    transferConfig: {
      contentTypes: contentTypes.map(type => ({
        ...type,
        fields: type.fields.map(({ required, ...field }) => required === undefined ? field : { ...field, required }),
      })),
      taxonomies: extension.taxonomies,
    },
    schema: { entries, terms, revisions, entryTerms, redirects, entrySearch, formSubmissions, formSubmissionNonces },
    migrations: [
      {
        id: 'cms-0000-content',
        path: fileURLToPath(new URL('../migrations/0000_content.sql', import.meta.url)),
      },
      { id: 'cms-0001-entry-versions', path: fileURLToPath(new URL('../migrations/0001_entry_versions.sql', import.meta.url)) },
      { id: 'cms-0002-revisions', path: fileURLToPath(new URL('../migrations/0002_revisions.sql', import.meta.url)) },
      { id: 'cms-0003-taxonomies', path: fileURLToPath(new URL('../migrations/0003_taxonomies.sql', import.meta.url)) },
      { id: 'cms-0004-localized-settings', path: fileURLToPath(new URL('../migrations/0004_localized_settings.sql', import.meta.url)) },
      { id: 'cms-0005-redirects', path: fileURLToPath(new URL('../migrations/0005_redirects.sql', import.meta.url)) },
      { id: 'cms-0006-search', path: fileURLToPath(new URL('../migrations/0006_search.sql', import.meta.url)) },
      { id: 'cms-0007-form-submissions', path: fileURLToPath(new URL('../migrations/0007_form_submissions.sql', import.meta.url)) },
      { id: 'cms-0008-form-submission-nonces', path: fileURLToPath(new URL('../migrations/0008_form_submission_nonces.sql', import.meta.url)) },
      { id: 'cms-0009-public-queries', path: fileURLToPath(new URL('../migrations/0009_public_queries.sql', import.meta.url)) },
    ],
    register: async (app, context) => {
      if (entryStore instanceof PostgresEntryStore && entryStore.db !== context.db) {
        throw new Error('PostgresEntryStore must use the same database instance as the application.');
      }
      const profile = profileFor(context.site);
      if (options.contact?.enabled) {
        validateContactConfig({ ...context, site: { ...context.site, locales: profile.locales } }, options.contact.consent);
      }
      const invalidateHtmlCache = context.htmlCache?.invalidate;
      const db = context.db as Database;
      registerRedirectsApi(app, context.auth, createRedirectAdminService(db, { ...profile, routes: profile.types },
        (url) => app.hasRoute({ method: 'GET', url })), invalidateHtmlCache);
      // Entry services are shared. Classify their failures inside this request's API scope.
      app.addHook('onError', async (request, _reply, error) => {
        if (error instanceof BlockMigrationError) {
          request.log.error(requestLogFields(request, 'block_migration_failed', { status: 500 }));
        }
      });
      const entryOperations = createEntryOperations({
        store: storeFor(context),
        onPublicationChange: () => { sitemapVersion++; },
        ...profile,
        preserveAdvancedSeo: !profile.advancedSeo,
        blocks,
        media: context.media,
      });
      if (usesCanvas) {
        // Field-only definitions are valid in CMS, even without a builder renderer.
        const catalog = describeCatalog(new Map(blocks.list().map(block => [
          'cms/' + block.name, { ...block, category: 'CMS', richText: richTextSchema },
        ])));
        app.get('/canvas', { onRequest: context.auth.requirePermission('entries.edit') }, async () => ({ blocks: catalog }));
      }
      registerCmsApi(app, {
        ...entryOperations,
        textEditor,
        auth: context.auth,
        blocks,
        invalidateHtmlCache,
        extension,
        profile,
        db,
      });
      registerSiteApi(app, context.auth, siteFor(context, profile));
      registerSubmissionsApi(app, context.auth, createSubmissionAdminService({
        store: options.submissionStore ?? new PostgresFormSubmissionStore(context.db as Database),
        locales: profile.locales,
      }));
    },
    public: async (app, context) => {
      const profile = profileFor(context.site);
      const { locales, defaultLocale } = profile;
      const scopedContext = {
        ...context, site: { ...context.site, locales, defaultLocale, archiveEnabled: true },
      };
      const publicConfig = {
        locales, defaultLocale, types: profile.types.map(({ name }) => name),
        routes: profile.types, taxonomies: profile.taxonomies,
      };
      const siteData = siteFor(context, profile).resolve;
      if (options.contact?.enabled) {
        await registerContactRoutes(app, scopedContext, {
          service: createFormService({ store: new PostgresFormSubmissionStore(context.db as Database), locales }),
          consent: options.contact.consent, now: context.now, siteData,
        });
      }
      const previewConfig = { ...publicConfig, siteData };
      if (usesCanvas) registerCanvasPreview(app, scopedContext, storeFor(context), blocks, { ...previewConfig, contentTypes: profile.types });
      registerDraftPreview(app, scopedContext, storeFor(context), blocks, previewConfig);
      await registerPublicRoutes(app, scopedContext, context.db as Database, {
        blocks, config: publicConfig, extension: extension.public, siteData, sitemapVersion: () => sitemapVersion,
      });
    },
    mediaUsage: async (mediaId, context) => {
      const { types, locales } = profileFor(context.site);
      return (await storeFor(context).findByMediaId(mediaId, context)).map((row) =>
        locales.includes(row.locale) && types.some(({ name }) => name === row.type)
          ? { label: `${row.title} (${row.locale.toUpperCase()})`, href: adminEntryPath(row.type, row.id) }
          : { label: 'Используется в недоступном материале' });
    },
    templates: {
      page: fileURLToPath(new URL('../templates/Page.svelte', import.meta.url)),
      post: fileURLToPath(new URL('../templates/Post.svelte', import.meta.url)),
      archive: fileURLToPath(new URL('../templates/Archive.svelte', import.meta.url)),
      '404': fileURLToPath(new URL('../templates/NotFound.svelte', import.meta.url)),
    },
    templateSamples: createCmsTemplateSamples(contentTypes, blocks),
    optionalTemplates: {
      contact: fileURLToPath(new URL('../templates/Contact.svelte', import.meta.url)),
      search: fileURLToPath(new URL('../templates/Search.svelte', import.meta.url)),
      taxonomy: fileURLToPath(new URL('../templates/Taxonomy.svelte', import.meta.url)),
    },
    blocks: components,
    blockAliases: cmsBlockAliases,
    builder: {
      reservesPath(prefix, locales) {
        return isReservedPageSlug(prefix, locales)
          || publicPrefixes.includes(prefix);
      },
      blocks: blocks.list()
        .filter(({ name }) => Object.hasOwn(components, name))
        .map((block) => ({ ...block, category: 'CMS', richText: richTextSchema })),
    },
    permissions: [
      { name: 'forms.read', minRole: 'admin' },
      { name: 'forms.manage', minRole: 'admin' },
      { name: 'site.manage', minRole: 'admin' },
      { name: 'redirects.manage', minRole: 'admin' },
      ...extension.permissions,
      { name: 'entries.edit', minRole: 'author' },
      { name: 'entries.publish', minRole: 'editor' },
      { name: 'entries.delete', minRole: 'author' },
    ],
    admin: {
      group: { label: 'CMS' },
      menu: [
        { label: 'Настройки сайта', path: 'site', permission: 'site.manage' },
        { label: 'Меню', path: 'menus', permission: 'site.manage' },
        { label: 'Редиректы', path: 'redirects', permission: 'redirects.manage' },
        { label: 'Страницы', path: 'pages', permission: 'entries.edit' },
        ...extension.admin.menu,
        ...extraSections.filter(({ path }) => !extension.admin.menu.some(own => own.path === path))
          .map(section => ({ ...section, permission: 'entries.edit' })),
        { label: 'Обращения', path: 'submissions', permission: 'forms.read' },
      ],
      pages: [
        { path: 'submissions', component: fileURLToPath(new URL('../admin/SubmissionsPage.svelte', import.meta.url)) },
        { path: 'submissions/:id', component: fileURLToPath(new URL('../admin/SubmissionPage.svelte', import.meta.url)) },
        { path: 'site', component: fileURLToPath(new URL('../admin/SiteSettingsPage.svelte', import.meta.url)) },
        { path: 'menus', component: fileURLToPath(new URL('../admin/MenusPage.svelte', import.meta.url)) },
        { path: 'redirects', component: fileURLToPath(new URL('../admin/RedirectsPage.svelte', import.meta.url)) },
        { path: 'pages', component: lists },
        { path: 'pages/new', component: editorComponent, standalone },
        { path: 'pages/:id', component: editorComponent, standalone },
        ...extraPages,
        ...extension.admin.pages,
      ],
    },
  });
  return cms;
}

export const cmsModule = createCmsModule();
