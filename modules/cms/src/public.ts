import { createSeoFeeds } from './seo/feeds.ts';
import { registerSearchRoutes } from './search/routes.ts';
import { createSearchService } from './search/service.ts';
import { PostgresSearchStore } from './search/store-postgres.ts';
import { registerSeoRoutes } from './seo/routes.ts';
import { buildMetadata } from './seo/metadata.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../../../packages/db/src/index.ts';
import type { PublicModuleContext } from '../../../packages/module-kit/src/index.ts';
import type { RenderResult } from '../../../packages/theme-kit/src/index.ts';
import type { CmsEntryExtension } from './entry-extension.ts';
import type { PublicStoreConfig } from './public/store.ts';
import type { BlockRegistry } from './blocks/registry.ts';
import { parsePublicPath } from './paths.ts';
import { prepareEntryForRender } from './render-entry.ts';
import { CmsPublicStore } from './public/store-postgres.ts';
import type { ResolveSite } from './site/service.ts';
import { cmsDocument, renderCms, sendCmsDocument, sendCmsHtml } from './public/render.ts';
import { registerCmsFallbackAssets } from './public/fallback.ts';

function isCacheableResponse(reply: FastifyReply) {
  const cacheControl = String(reply.getHeader('cache-control') ?? '');
  return reply.statusCode === 200 && !reply.hasHeader('set-cookie') && !reply.hasHeader('vary')
    && !/(?:^|,)\s*(?:private|no-store)\s*(?:=|,|$)/i.test(cacheControl);
}

export async function registerPublicRoutes(
  app: FastifyInstance,
  context: PublicModuleContext,
  db: Database,
  deps: {
    blocks: BlockRegistry;
    log?: { error(obj: object, msg: string): void };
    config: PublicStoreConfig;
    siteData: ResolveSite;
    extension?: CmsEntryExtension['public'];
    sitemapVersion: () => number;
  },
) {
  const { config, extension } = deps;
  const { locales, defaultLocale } = config;
  const store = new CmsPublicStore(db, config, deps.siteData);
  await store.assertRoutesAvailable();
  const feeds = createSeoFeeds({
    store, settings: context.settings, origin: context.publicOrigin, ...config, sitemapVersion: deps.sitemapVersion,
  });
  registerSeoRoutes(app, feeds, { ...config, rss: extension !== undefined });
  registerCmsFallbackAssets(app);
  registerSearchRoutes(app, context,
    createSearchService({ store: new PostgresSearchStore(db, config), locales }), deps.siteData);
  extension?.registerRoutes(app, context, db, store);
  const pending = new WeakMap<FastifyRequest, () => void>();
  app.get('/*', {
    // The route hook runs after the app's onSend hooks have set response headers.
    onSend: context.htmlCache ? (request, reply, payload, done) => {
      const remember = pending.get(request);
      pending.delete(request);
      if (remember && typeof payload === 'string' && isCacheableResponse(reply)
        && /^text\/html(?:;|$)/i.test(String(reply.getHeader('content-type')))) {
        remember();
      }
      done(null, payload);
    } : undefined,
  }, async (request, reply) => {
    const cache = context.htmlCache && request.method === 'GET' && request.headers.cookie === undefined
      && request.headers.authorization === undefined && !request.user && !request.previewTheme
      && !request.url.includes('?') && isCacheableResponse(reply) ? context.htmlCache.begin() : undefined;
    const theme = await context.public.forRequest(request);
    const pathname = request.url.split('?')[0];
    const route = parsePublicPath(pathname, locales, defaultLocale);
    if ('reserved' in route) return reply.callNotFound();
    if ('notFound' in route) {
      const defaultData = await store.siteData(context.site.defaultLocale);
      const rendered = await renderCms('cms/404', {
        entry: null,
        site: context.site,
        settings: defaultData.values,
        menus: defaultData.menus,
        locale: context.site.defaultLocale,
        assetBase: theme.assetBase,
        translations: [],
      }, theme);
      return sendCmsHtml(reply, context.site.defaultLocale, rendered, 404);
    }

    const key = { path: pathname, locale: route.locale, theme: theme.assetBase };
    const cached = cache?.get(key);
    if (cached !== undefined) return sendCmsDocument(reply, cached);

    const sendPublished = (rendered: RenderResult) => {
      const html = cmsDocument(route.locale, rendered);
      if (cache) pending.set(request, () => cache.set(key, html));
      return sendCmsDocument(reply, html);
    };

    const site = context.site;
    const siteData = await store.siteData(route.locale);
    const renderSettings = siteData.values;
    const pageProps = {
      entry: null, site, settings: renderSettings, menus: siteData.menus,
      locale: route.locale, assetBase: theme.assetBase, translations: [],
    };
    const missing = async () => sendCmsHtml(reply, route.locale, await renderCms('cms/404', pageProps, theme), 404);
    if ('archive' in route && extension) {
      const rendered = await extension.archive(pageProps, theme, store, {
        page: (request.query as { page?: unknown }).page, origin: context.publicOrigin,
      });
      return rendered ? sendPublished(rendered) : missing();
    }

    const entry = await store.find(pathname);
    if (!entry) {
      const redirect = await store.resolveRedirect(pathname, deps.log ?? request.log);
      if (redirect) return reply.redirect(redirect.location, redirect.code);
      return missing();
    }

    const { translations, seoEntries } = await store.translationData(entry.translationGroup);
    let image: string | undefined;
    if (entry.seo?.imageMediaId) {
      const media = (await context.media.resolve([entry.seo.imageMediaId])).get(entry.seo.imageMediaId);
      if (media) {
        try {
          const url = new URL(media.url, context.publicOrigin);
          if (['http:', 'https:'].includes(url.protocol)) image = url.href;
        } catch {
          // Invalid media URLs are omitted from metadata.
        }
      }
    }
    const seo = buildMetadata(entry, {
      name: typeof renderSettings['site.name'] === 'string' ? renderSettings['site.name'] : '',
      description: typeof renderSettings['site.description'] === 'string' ? renderSettings['site.description'] : '',
      defaultLocale,
      translations: seoEntries,
      image,
    }, context.publicOrigin);
    const navigation = await extension?.navigation(entry, store, defaultLocale);
    const rendered = await renderCms(entry.type === 'post' ? 'cms/post' : 'cms/page', {
      seo,
      entry: await prepareEntryForRender(entry, { ...deps, log: deps.log ?? request.log, media: context.media, locale: route.locale }),
      site,
      settings: renderSettings,
      menus: siteData.menus,
      locale: route.locale,
      assetBase: theme.assetBase,
      blockVersions: Object.fromEntries(deps.blocks.describe().map((block) => [block.name, block.version])),
      translations,
      navigation,
    }, theme);
    return sendPublished(rendered);
  });
}
