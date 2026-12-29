import { createSignedTokenService } from './http/signed-token.ts';
import { createRequestRateLimiter, type RequestRateLimitStore } from './http/rate-limit.ts';
import { PostgresRequestRateLimitStore } from './http/rate-limit-postgres.ts';
import { registerSiteSettingsRoutes } from './settings/routes.ts';
import { createSettingsService } from './settings/service.ts';
import { PostgresSettingsStore } from './settings/store-postgres.ts';
import type { SettingsStore } from './settings/store.ts';
import { registerThemePreview } from './themes/preview.ts';
import { registerThemeRoutes } from './themes/routes.ts';
import { savedThemeMediaUsage, ThemeHost } from './themes/host.ts';
import { createPublicReadiness } from './themes/readiness.ts';
import { PostgresThemeStore } from './themes/store-postgres.ts';
import type { ThemeStore } from './themes/store.ts';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { validatorCompiler } from 'fastify-type-provider-zod';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { createDb, type Database } from '@zveno/db';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { needsTheme, type ModuleContext, type PublicServices, type ReleaseAssets, type SiteConfig } from '@zveno/module-kit';
import { registerGenerationGuard, registerReleaseAssets } from './release.ts';
export { kernelPermissions } from './auth/permissions.ts';
import type { RuntimeEnv } from './env.ts';
import { registerAdmin } from './admin-static.ts';
import { PermissionRegistry } from './auth/permissions.ts';
import { hashPassword, verifyPassword } from './auth/passwords.ts';
import { registerAuth } from './auth/plugin.ts';
import { createSessionToken, csrfTokenFor, hashSessionToken, safeEqual } from './auth/sessions.ts';
import { PostgresAuthStore } from './auth/store-postgres.ts';
import type { AuthStore } from './auth/store.ts';
import { handleFrameworkError, registerErrorHandling } from './errors.ts';
import { registerIslands } from './islands.ts';
import { createHtmlCache } from './html-cache.ts';
import { RequestLogController, requestLogger, restrictChildBindings, serverLogger } from './logging.ts';
import { registerMediaRoutes } from './media/routes.ts';
import { createMediaService } from './media/service.ts';
import { PostgresMediaStore } from './media/store-postgres.ts';
import type { MediaStore } from './media/store.ts';
import { mimeTypes } from './static.ts';
import { DiskStorage } from './storage/disk.ts';
import { createStorage } from './storage/factory.ts';
import { registerDiskMedia } from './storage/routes.ts';
import type { Storage } from './storage/storage.ts';
import { themeFilePath, type LoadedTheme } from './theme-loader.ts';
import { registerRealtimeAdapter, registerRealtimeRoute } from './realtime/plugin.ts';
import { RealtimeSubscriptions } from './realtime/subscriptions.ts';
import { createReadinessCheck } from './readiness.ts';

export type AppEnv = {
  requestTokenSecret?: string;
  publicOrigin: string;
  trustProxy: false | number | string[];
  production: boolean;
  htmlCache?: boolean;
};

export type CreateAppOptions = {
  runtime?: ReleaseAssets;
  /** Install instance-wide hooks before the first route is registered. */
  configureServer?: (app: FastifyInstance) => void;
  requestRateLimitStore?: RequestRateLimitStore;
  settingsStore?: SettingsStore;
  themes?: {
    root: string; fixed?: LoadedTheme; devDefault?: LoadedTheme; devStaticTemplates?: ModuleRegistry['requiredTemplates'];
    builtinDir?: string; store?: ThemeStore; maxBytes?: number; allowCodeInstall?: boolean;
  };
  public?: PublicServices;
  theme?: LoadedTheme;
  /** Separate IP counters and connection budget for this app within the process limit. */
  realtimeConnectionQuota?: number;
  logger?: FastifyServerOptions['logger'];
  database?: { db: Database; close: () => Promise<unknown> };
  authStore?: AuthStore;
  env?: AppEnv;
  now?: () => Date;
  adminDir?: string | null;
  islandsDir?: string;
  storage?: Storage;
  storageEnv?: RuntimeEnv['storage'];
  mediaMaxBytes?: number;
  mediaStore?: MediaStore;
};

// Fastify 5.12 закрывает доверие при числовом trustProxy (никогда не доверяет прокси),
// поэтому число хопов превращается в функцию: доверяются первые `hops` адресов цепочки
// от сокета, клиентом считается следующий. Сервер при этом должен быть доступен
// только через прокси, иначе клиент подставит весь X-Forwarded-For сам.
function trustProxyOption(value: AppEnv['trustProxy']): FastifyServerOptions['trustProxy'] {
  if (typeof value === 'number') return (_address: string, hop: number) => hop < value;
  return value;
}

const defaultEnv: AppEnv = {
  publicOrigin: 'http://127.0.0.1:3000',
  trustProxy: false,
  production: false,
};

export type ZvenoApp = {
  app: FastifyInstance;
  registry: ModuleRegistry;
  storage?: Storage;
};

async function registerThemeAssets(
  app: FastifyInstance, findTheme: (name: string) => LoadedTheme | null, previous?: ReadonlyMap<string, string>,
) {
  app.get('/themes/:name/:version/assets/*', async (request, reply) => {
    const params = request.params as { name: string; version: string; '*': string };
    const theme = findTheme(params.name);
    const path = theme && params.name === theme.name && params.version === theme.version
      ? themeFilePath(theme, params['*']) : previous?.get(request.raw.url?.split('?', 1)[0] ?? '');
    if (!path) return reply.code(404).send({ error: 'Asset not found' });
    try {
      const content = await readFile(path);
      return reply.type(mimeTypes[extname(path)] ?? 'application/octet-stream').send(content);
    } catch {
      return reply.code(404).send({ error: 'Asset not found' });
    }
  });
}

export async function createApp(
  site: SiteConfig,
  options: CreateAppOptions = {},
): Promise<ZvenoApp> {
  const registry = new ModuleRegistry(site.modules, site.locales);
  // A transaction cannot protect references in another database or schema.
  for (const store of [options.mediaStore, options.themes?.store]) {
    if ((store instanceof PostgresMediaStore || store instanceof PostgresThemeStore)
      && store.db !== options.database?.db) {
      throw new Error('PostgreSQL media and theme stores must use the same database instance as the application.');
    }
  }
  const env = options.env ?? defaultEnv;
  const htmlCache = env.htmlCache === true ? createHtmlCache() : undefined;
  const invalidateHtmlCache = htmlCache?.invalidate;
  const app = Fastify({
    logger: serverLogger(options.logger),
    logController: new RequestLogController(),
    childLoggerFactory: requestLogger,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    frameworkErrors: handleFrameworkError,
    trustProxy: trustProxyOption(env.trustProxy),
  });
  if (options.logger !== false) restrictChildBindings(app.log);
  options.configureServer?.(app);
  app.setValidatorCompiler(validatorCompiler);
  registerErrorHandling(app);
  registerGenerationGuard(app, options.runtime?.generation);

  const islandsFor = await registerIslands(app, registry.modules, options.islandsDir ?? resolve('dist/islands'), options.runtime);

  // postgres.js подключается при первом запросе, поэтому приложение без базы
  // собирается и отвечает на маршруты, которые к ней не обращаются.
  const database = options.database ?? createDb();
  app.addHook('onClose', async () => {
    await database.close();
  });

  const realtime = new RealtimeSubscriptions(registry.modules);
  await registerRealtimeAdapter(app, realtime);
  // Session lookup and theme preview would otherwise reach the database outside
  // the readiness deadline, even on the process-only health route.
  app.addHook('onRequest', async request => {
    const path = request.routeOptions.url;
    if ((request.method === 'GET' || request.method === 'HEAD') && (path === '/api/health' || path === '/api/ready')) {
      delete request.headers.cookie;
    }
  });
  const permissions = new PermissionRegistry(registry.modules, undefined, {
    themesAvailable: !!options.themes,
    themeInstallSince: options.themes?.allowCodeInstall === true && !options.themes.fixed
      ? (options.now?.() ?? new Date()).getTime() : undefined,
  });
  const secureCookies = env.production || env.publicOrigin.startsWith('https://');
  const auth = await registerAuth(app, {
    store: options.authStore ?? new PostgresAuthStore(database.db),
    permissions,
    publicOrigin: env.publicOrigin,
    secureCookies,
    now: options.now,
  });

  if (options.runtime) registerReleaseAssets(app, site, options.runtime, auth);
  registerRealtimeRoute(app, realtime, env.publicOrigin, options.realtimeConnectionQuota);

  app.get('/api/health', async () => ({
    ok: true,
    service: 'zveno-kernel',
    modules: registry.modules.map((module) => `${module.name}@${module.version}`),
  }));
  const themeRequired = needsTheme(site);

  const storageEnv = options.storageEnv ?? { kind: 'disk' as const, uploadsDir: 'uploads' };
  const storage: Storage = options.storage ?? createStorage(storageEnv);
  // /media читает тот каталог, в который пишет дисковое хранилище; у S3 файлы
  // раздаются по publicUrl.
  if (storage instanceof DiskStorage) registerDiskMedia(app, storage.root);
  const mediaStore = options.mediaStore ?? new PostgresMediaStore(database.db);
  // Disabling the last public module leaves saved logo references in PostgreSQL.
  const savedThemes = !options.themes && mediaStore instanceof PostgresMediaStore
    ? new PostgresThemeStore(mediaStore.db) : undefined;
  const mediaService = createMediaService({
    store: mediaStore,
    storage,
    locales: site.locales,
    usage: async (mediaId, permissions, transaction) => {
      const places = themeHost ? await themeHost.mediaUsage(mediaId, transaction)
        : savedThemes ? await savedThemeMediaUsage(savedThemes, mediaId, transaction) : [];
      if (mediaStore instanceof PostgresMediaStore && await mediaStore.isRetained(mediaId, transaction)) {
        places.push({ label: 'Используется в сохранённых данных расширения' });
      }
      for (const module of registry.modules) {
        if (module.mediaUsage) {
          const context = contextFor(module.name);
          const scope = transaction ? { ...context, sourceDb: context.db, db: transaction } : context;
          places.push(...await module.mediaUsage(mediaId, scope, permissions));
        }
      }
      return places;
    },
    now: options.now,
    invalidateHtmlCache,
  });
  const themeHost = options.themes ? new ThemeHost({
    root: options.themes.root,
    requireActive: themeRequired,
    fixed: options.themes.fixed,
    devDefault: env.production ? undefined : options.themes.devDefault,
    devStaticTemplates: env.production ? undefined : options.themes.devStaticTemplates,
    builtinDir: options.themes.builtinDir,
    store: options.themes.store ?? new PostgresThemeStore(database.db),
    requiredTemplates: registry.requiredTemplates,
    log: app.log, media: mediaService.services, storage, siteName: site.name, site, invalidateHtmlCache,
  }) : null;
  if (themeHost) {
    app.addHook('onClose', async () => themeHost.close());
    await themeHost.init();
    registerThemePreview(app, { host: themeHost, sessionUser: auth.sessionUser, secure: secureCookies });
    await registerThemeRoutes(app, { host: themeHost, auth, maxBytes: options.themes?.maxBytes, storage });
  }
  const publicThemes = themeHost?.publicThemes() ?? (options.public ? { forRequest: async () => options.public! } : null);
  const themeReady = themeHost
    ? (deadline: number) => themeHost.ready(deadline)
    : createPublicReadiness(options.public, registry.requiredTemplates, site);
  const ready = createReadinessCheck(database.db, themeRequired ? themeReady : undefined);
  app.get('/api/ready', async (_request, reply) => {
    const ok = await ready();
    return reply.header('Cache-Control', 'no-store').code(ok ? 200 : 503).send({ ok });
  });
  const security = env.requestTokenSecret ? {
    ...createSignedTokenService({ secret: env.requestTokenSecret, now: options.now }),
    ...createRequestRateLimiter({ store: options.requestRateLimitStore ?? new PostgresRequestRateLimitStore(database.db), now: options.now }),
  } : null;
  const baseContext: Omit<ModuleContext, 'islands' | 'realtime'> = {
    security,
    credentials: { hashPassword, verifyPassword, createSessionToken, hashSessionToken, csrfTokenFor, safeEqual, secureCookies },
    now: options.now,
    publicOrigin: env.publicOrigin,
    settings: createSettingsService(options.settingsStore ?? new PostgresSettingsStore(database.db), invalidateHtmlCache),
    ...(htmlCache ? { htmlCache } : {}),
    site,
    db: database.db,
    auth,
    media: mediaService.services,
  };
  function contextFor(moduleName: string): ModuleContext {
    return { ...baseContext, islands: islandsFor(moduleName), realtime: realtime.forModule(moduleName) };
  }

  registerSiteSettingsRoutes(app, baseContext);
  await registerMediaRoutes(app, {
    service: mediaService,
    auth,
    maxBytes: options.mediaMaxBytes ?? 20 * 1024 * 1024,
  });
  for (const module of registry.modules) {
    const context = contextFor(module.name);
    const register = module.register;
    if (register) {
      await app.register(async (scope) => {
        await register(scope, context);
      }, { prefix: `/api/${module.name}` });
    }
    const registerSite = module.registerSite;
    if (registerSite) {
      await app.register(async (scope) => {
        await registerSite(scope, context);
      }, { prefix: '/_site' });
    }
    if (publicThemes) {
      await module.public?.(app, { ...context, public: publicThemes });
    }
  }
  if (themeHost) await registerThemeAssets(app, (name) => themeHost.loaded(name), options.runtime?.previous);
  else if (options.theme) await registerThemeAssets(app, (name) => options.theme?.name === name ? options.theme : null);

  const adminDir = options.adminDir === undefined
    ? resolve(process.cwd(), 'dist/admin')
    : options.adminDir;
  // Диск раздаётся с того же адреса; внешнему хранилищу нужен свой источник в img-src.
  const imageSources = storageEnv.kind === 's3' ? [new URL(storageEnv.publicUrl).origin] : [];
  if (adminDir) registerAdmin(app, adminDir, { imageSources });

  return { app, registry, storage };
}
