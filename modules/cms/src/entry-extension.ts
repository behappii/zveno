import type { FastifyInstance } from 'fastify';
import type { Database } from '@zveno/db';
import type { AdminDefinition, ModuleAuth, PermissionDefinition, PublicModuleContext, PublicServices } from '@zveno/module-kit';
import type { RenderResult, TemplateProps } from '@zveno/theme-kit';
import type { EntryCommands, EntryService } from './entries/service.ts';
import type { CmsPublicStore } from './public/store-postgres.ts';
import type { TaxonomyDefinition } from './taxonomies/types.ts';
import { defineType, type ContentTypeDefinition } from './types.ts';
import { entryPrefix, isReservedPageSlug } from './paths.ts';

/** Validate once when composing the module, before constructing editor and HTTP routes. */
export function entryTypes(types: readonly ContentTypeDefinition[], taxonomies: readonly TaxonomyDefinition[]) {
  const names = new Set<string>();
  const prefixes = new Set(taxonomies.map(({ name }) => name));
  return types.map(type => {
    defineType(type);
    if (names.has(type.name)) throw new Error(`Duplicate CMS content type: ${type.name}`);
    names.add(type.name);
    if (type.name === 'page' || type.name === 'post') {
      if (type.path !== undefined) throw new Error(`Cannot override CMS path for ${type.name}`);
      return type;
    }
    const path = type.path === undefined ? `/${type.name}/:slug` : type.path;
    if (typeof path !== 'string' || !/^\/[a-z][a-z0-9-]*\/:slug$/.test(path)) {
      throw new Error(`Invalid CMS path for ${type.name}: ${path}`);
    }
    const prefix = entryPrefix({ name: type.name, path });
    if (isReservedPageSlug(prefix, [])) throw new Error(`Reserved CMS route: ${path}`);
    if (prefixes.has(prefix)) throw new Error(`Conflicting CMS route: ${path}`);
    prefixes.add(prefix);
    return { ...type, path };
  });
}

export type CmsContentProfile = {
  locales: readonly string[];
  defaultLocale: string;
  types: readonly ContentTypeDefinition[];
  taxonomies: readonly TaxonomyDefinition[];
  advancedSeo: boolean;
};

export type EntryRouteContext = {
  service: EntryService;
  commands: EntryCommands;
  auth: ModuleAuth;
  db: Database;
  profile: CmsContentProfile;
  invalidateHtmlCache?: () => void;
};

export type ArchiveRequest = { page?: unknown; origin: string };

export type CmsEntryExtension = {
  contentTypes: readonly ContentTypeDefinition[];
  taxonomies: readonly TaxonomyDefinition[];
  registerRoutes: (app: FastifyInstance, context: EntryRouteContext) => void;
  permissions: readonly PermissionDefinition[];
  editorComponent: string;
  admin: Pick<AdminDefinition, 'menu' | 'pages'>;
  public: {
    registerRoutes: (app: FastifyInstance, context: PublicModuleContext, db: Database, store: CmsPublicStore) => void;
    archive: (props: TemplateProps, theme: PublicServices, store: CmsPublicStore, request: ArchiveRequest) => Promise<RenderResult | null>;
    navigation: (entry: NonNullable<TemplateProps['entry']>, store: CmsPublicStore, defaultLocale: string) => Promise<TemplateProps['navigation']>;
  };
};
