import type { FastifyInstance } from 'fastify';
import type { Database } from '../../../packages/db/src/index.ts';
import type { AdminDefinition, ModuleAuth, PermissionDefinition, PublicModuleContext, PublicServices } from '../../../packages/module-kit/src/index.ts';
import type { RenderResult, TemplateProps } from '../../../packages/theme-kit/src/index.ts';
import type { EntryCommands, EntryService } from './entries/service.ts';
import type { PostgresPublicContentStore } from './public/store-postgres.ts';
import type { TaxonomyDefinition } from './taxonomies/types.ts';
import type { ContentTypeDefinition } from './types.ts';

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
    registerRoutes: (app: FastifyInstance, context: PublicModuleContext, db: Database, store: PostgresPublicContentStore) => void;
    archive: (props: TemplateProps, theme: PublicServices, store: PostgresPublicContentStore, request: ArchiveRequest) => Promise<RenderResult | null>;
    navigation: (entry: NonNullable<TemplateProps['entry']>, store: PostgresPublicContentStore, defaultLocale: string) => Promise<TemplateProps['navigation']>;
  };
};
