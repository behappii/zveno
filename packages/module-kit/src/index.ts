import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { BuilderDefinition } from './builder.ts';
import type { ModuleMaintenance } from './maintenance.ts';
import type { TemplateSample } from './templates.ts';

export type { BlockDefinition, BlockField, BlockMigration, GroupField, ScalarField } from './blocks.ts';
export type { BuilderBlock, BuilderDefinition, BuilderTarget, Props } from './builder.ts';
export type { MaintenanceCommand, MaintenanceContext, ModuleBackfill, ModuleMaintenance } from './maintenance.ts';
export type {
  ArchiveCard, Block, ContentEntry, Pagination, RequiredTemplate, TemplateContent, TemplateSample,
  TemplateSampleProps, TranslationLink,
} from './templates.ts';
export { logFields, requestLogFields } from './logging.ts';
export { readSiteValues, siteKeys, siteSettingText, siteValuesSchema, type SiteValues } from './site-settings.ts';

export const roles = ['author', 'editor', 'admin'] as const;
export type Role = (typeof roles)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (roles as readonly string[]).includes(value);
}

export function roleAtLeast(role: Role, minimum: Role): boolean {
  const have = roles.indexOf(role);
  const need = roles.indexOf(minimum);
  // Неизвестная роль не получает права: проверка не должна открываться при ошибке в данных.
  return have !== -1 && need !== -1 && have >= need;
}

export type PermissionDefinition = {
  name: string;
  minRole: Role;
};

export type AuthUser = {
  id: number;
  email: string;
  role: Role;
  permissions: readonly string[];
};

export type RouteGuard = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

export type ModuleAuth = {
  sessionUser(request: FastifyRequest): Promise<AuthUser | null>;
  requireUser: RouteGuard;
  requirePermission: (name: string) => RouteGuard;
};

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    fields?: Record<string, string>,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.details = details;
  }
}

export type Migration = {
  id: string;
  path: string;
};

export type SiteContext = {
  name: string;
  locales: readonly string[];
  defaultLocale: string;
};

// Верхняя граница integer в Postgres: большее число дало бы ошибку базы.
export const MAX_DB_INTEGER = 2147483647;

export type ResolvedMedia = {
  id: number;
  url: string;
  width: number;
  height: number;
  mime: string;
  alt: Record<string, string>;
  variants: Array<{ format: 'webp' | 'avif'; width: number; url: string }>;
};

export type MediaServices = {
  resolve(ids: readonly number[]): Promise<Map<number, ResolvedMedia>>;
  // Pass the active module write transaction when validating new references.
  exists(ids: readonly number[], options?:
    | { verifyFiles?: false; transaction?: unknown }
    | { verifyFiles: boolean; transaction?: never }
  ): Promise<Set<number>>;
};

export type SettingsServices = {
  getMany(keys: readonly string[], locale: string): Promise<Record<string, unknown>>;
  setMany(values: Record<string, unknown>, locale: string): Promise<void>;
};

export function requireSiteLocale(locale: string, locales: readonly string[]) {
  if (!locales.includes(locale)) throw new ApiError(404, 'not_found', 'Язык не найден');
}

export function parseSiteSettings<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const fields = Object.fromEntries(parsed.error.issues.map(issue => [issue.path.join('.'), issue.message]));
  throw new ApiError(422, 'validation_failed', 'Проверьте настройки', fields);
}

export type RateLimitInput = { scope: string; key: string; limit: number; windowMs: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };
export type SecurityServices = {
  signToken(input: { purpose: string; payload: Record<string, unknown>; expiresAt: Date }): string;
  verifyToken(token: string, purpose: string): Record<string, unknown> | null;
  consumeRateLimit(input: RateLimitInput): Promise<RateLimitResult>;
  clientKey(ip: string): string;
};

export type CredentialPrimitives = {
  hashPassword(password: string): Promise<string>;
  verifyPassword(hash: string | null, password: string): Promise<boolean>;
  createSessionToken(): string;
  hashSessionToken(token: string): string;
  csrfTokenFor(token: string): string;
  safeEqual(a: string, b: string): boolean;
  secureCookies: boolean;
};

export type RealtimeChannel = {
  authorize(request: FastifyRequest, key: string): Promise<boolean>;
};

export type RealtimeServices = {
  publish(channel: string, key: string, version: number): Promise<void>;
};

export type IslandServices = {
  render(name: string, props: Record<string, unknown>, ssrBody: string): PublicRenderResult;
};

export type HtmlCacheKey = { path: string; locale: string; theme: string };

export type HtmlCache = {
  begin(): {
    get(key: HtmlCacheKey): string | undefined;
    set(key: HtmlCacheKey, html: string): void;
  };
  invalidate(): void;
};

export type ModuleContext = {
  islands: IslandServices;
  realtime: RealtimeServices;
  htmlCache?: HtmlCache;
  now?: () => Date;
  security: SecurityServices | null;
  credentials: CredentialPrimitives;
  publicOrigin: string;
  settings: SettingsServices;
  site: SiteContext;
  // db намеренно не типизирован: контракт модуля не зависит от Drizzle.
  // Модуль приводит его к Database из слоя базы данных в одном месте.
  db: unknown;
  auth: ModuleAuth;
  media: MediaServices;
};

export type PublicRenderResult = {
  head: string;
  body: string;
};

export type PublicServices = {
  archiveMode?: 'full' | 'paged';
  supports?: (template: string) => boolean;
  assetBase: string;
  render: (
    template: string,
    props: unknown,
  ) => PublicRenderResult | Promise<PublicRenderResult>;
};

export type PublicThemes = { forRequest(request: FastifyRequest): Promise<PublicServices> };

export type PublicModuleContext = ModuleContext & {
  public: PublicThemes;
};

export type AdminMenuItem = { label: string; path: string; permission?: string };
export type AdminPage = {
  path: string;
  component: string; // Путь к .svelte в исходниках, zveno:<module>/admin/... в готовом выпуске
  standalone?: boolean; // Без боковой навигации. Страница сама предоставляет выход в админку.
};
export type AdminDefinition = {
  group: { label: string };
  menu: readonly AdminMenuItem[];
  pages: readonly AdminPage[];
};

export type MediaUsage = { label: string; href?: string };
export type MediaUsageScope = { db: unknown; sourceDb?: unknown };

export type TransferValue = null | boolean | number | string | readonly TransferValue[] | { readonly [key: string]: TransferValue };

export type ModuleDefinition = {
  name: string;
  version: string;
  requires?: readonly string[];
  /** Exclusive first segments of public routes, without a locale or slash. */
  publicPrefixes?: readonly string[];
  /** Synchronous check after dependency resolution. Asset-only callers can omit the site's locales. */
  validateComposition?: (site: { modules: readonly ModuleDefinition[]; locales: readonly string[] }) => undefined;
  schema?: unknown;
  realtime?: Record<string, RealtimeChannel>;
  islands?: Readonly<Record<string, string>>; // Локальные имена и пути к .svelte либо ссылки готового выпуска
  migrations?: readonly Migration[];
  maintenance?: ModuleMaintenance;
  /** Stable, non-secret JSON describing this module's site-specific data model for buildId. */
  transferConfig?: { readonly [key: string]: TransferValue };
  register?: (
    app: FastifyInstance,
    context: ModuleContext,
  ) => void | Promise<void>;
  registerSite?: (
    app: FastifyInstance,
    context: ModuleContext,
  ) => void | Promise<void>;
  public?: (
    app: FastifyInstance,
    context: PublicModuleContext,
  ) => void | Promise<void>;
  admin?: AdminDefinition;
  templates?: Record<string, string>;
  /** One synchronous factory per required template, keyed by its local name. */
  templateSamples?: Readonly<Record<string, TemplateSample>>;
  optionalTemplates?: Record<string, string>;
  blocks?: Record<string, string>;
  /** Short keys used by existing themes and content, mapped to local component names in blocks. */
  blockAliases?: Readonly<Record<string, string>>;
  builder?: BuilderDefinition;
  permissions?: readonly PermissionDefinition[];
  // При удалении db уже указывает на транзакцию. sourceDb позволяет
  // привязать явно переданное хранилище только к транзакции его собственной БД.
  mediaUsage?: (mediaId: number, context: ModuleContext & MediaUsageScope, permissions?: readonly string[]) => Promise<MediaUsage[]>;
};

export function defineModule<T extends ModuleDefinition>(definition: T): T {
  if (!/^[a-z][a-z0-9-]*$/.test(definition.name)) {
    throw new Error(`Invalid module name: ${definition.name}`);
  }
  if (!definition.version) {
    throw new Error(`Module ${definition.name} must have a version`);
  }
  for (const permission of definition.permissions ?? []) {
    if (!permission.name) {
      throw new Error(`Module ${definition.name} has a permission without a name`);
    }
    if (!isRole(permission.minRole)) {
      throw new Error(`Invalid role for permission ${permission.name}: ${String(permission.minRole)}`);
    }
  }
  return {
    ...definition,
    requires: [...(definition.requires ?? [])],
  };
}

export type SiteConfig = SiteContext & {
  modules: readonly ModuleDefinition[];
  coreMigrations: readonly Migration[];
};

/** Approved by the operator and checked at startup. Never serialize this to a client. */
export type ReleaseModuleAssets = {
  directory: string;
  base: string;
  files: ReadonlySet<string>;
  admin?: string;
  islands?: string;
};

export type ReleaseAssets = {
  generation: string;
  modules: ReadonlyMap<string, ReleaseModuleAssets>;
  previous?: ReadonlyMap<string, string>;
};

// A missing file must never turn a public site into an empty one.
export function needsTheme({ modules }: Pick<SiteConfig, 'modules'>): boolean {
  return modules.some(module => module.public || Object.keys(module.templates ?? {}).length > 0);
}

export function defineSiteConfig<T extends SiteConfig>(config: T): T {
  if (!config.locales.includes(config.defaultLocale)) {
    throw new Error('The default locale must be present in locales');
  }
  if (new Set(config.locales).size !== config.locales.length) {
    throw new Error('Site locales must be unique');
  }
  return config;
}
