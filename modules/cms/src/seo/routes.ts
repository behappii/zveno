import type { FastifyInstance, FastifyReply } from 'fastify';
import type { createSeoFeeds } from './feeds.ts';

export function registerSeoRoutes(
  app: FastifyInstance,
  feeds: ReturnType<typeof createSeoFeeds>,
  config: { locales: readonly string[]; defaultLocale: string; rss: boolean },
) {
  const send = async (reply: FastifyReply, fn: () => Promise<string | null>, type: string) => {
    try {
      const xml = await fn();
      if (xml === null) return reply.callNotFound();
      return reply.header('cache-control', 'no-store').type(type).send(xml);
    } catch (error) {
      app.log.error(error, 'SEO feed generation failed');
      return reply.code(503).send('Feed unavailable');
    }
  };
  app.get('/sitemap.xml', (_req, reply) => send(reply, () => feeds.sitemapIndex(), 'application/xml; charset=utf-8'));
  for (const locale of config.locales) {
    app.get(`/sitemap-${locale}.xml`, (_req, reply) => send(reply, () => feeds.sitemap(locale), 'application/xml; charset=utf-8'));
    app.get(`/sitemap-${locale}-:part.xml`, (req, reply) => {
      const part = (req.params as { part: string }).part;
      return /^[2-9]\d*$|^1\d+$/.test(part)
        ? send(reply, () => feeds.sitemap(locale, Number(part)), 'application/xml; charset=utf-8')
        : reply.callNotFound();
    });
    const rssPath = `${locale === config.defaultLocale ? '' : `/${locale}`}/rss.xml`;
    if (config.rss) app.get(rssPath, (_req, reply) => send(reply, () => feeds.rss(locale), 'application/rss+xml; charset=utf-8'));
  }
}
