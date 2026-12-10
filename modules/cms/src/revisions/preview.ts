import { stripPublicSeoHead } from '../../../../packages/theme-kit/src/head.ts';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../../../../packages/db/src/index.ts';
import { roleAtLeast, type PublicModuleContext } from '../../../../packages/module-kit/src/index.ts';
import { escapeHtml } from '../../../../packages/theme-kit/src/index.ts';
import type { BlockRegistry } from '../blocks/registry.ts';
import type { PublicStoreConfig } from '../public/store.ts';
import type { EntryStore } from '../entries/store.ts';
import { adminEntryPath } from '../paths.ts';
import { renderCms, sendCmsHtml } from '../public/render.ts';
import { PostgresPublicContentStore } from '../public/store-postgres.ts';
import { prepareEntryForRender } from '../render-entry.ts';

// Themes may emit discovery links outside the head. Keep anchor text while
// removing its destination, and leave ordinary navigation and content intact.
function stripDiscoveryLinks(html: string, feedPaths: ReadonlySet<string>) {
  return html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/\1\s*>|<\/?([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi,
    (tag, _rawText, element: string | undefined) => {
      if (!element || !/^(a|link)$/i.test(element) || tag.startsWith('</')) return tag;
      const attributes = new Map<string, string>();
      const start = element.length + 1;
      for (const [, name, quoted, single, bare] of tag.slice(start, -1)
        .matchAll(/\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        const key = name.toLowerCase();
        if (!attributes.has(key)) attributes.set(key, quoted ?? single ?? bare ?? '');
      }
      const rel = (attributes.get('rel') ?? '').toLowerCase().split(/\s+/);
      const type = (attributes.get('type') ?? '').trim();
      const path = (attributes.get('href') ?? '').trim().split(/[?#]/, 1)[0];
      const discovery = attributes.has('hreflang') || rel.includes('canonical') ||
        /^(?:application|text)\/(?:rss|atom)\+xml(?:\s*;|$)/i.test(type) ||
        feedPaths.has(path);
      return discovery ? (element.toLowerCase() === 'a' ? '<a>' : '') : tag;
    });
}

// The preview sits outside the theme wrapper and needs its own scoped layout.
const previewStyles = `<link rel="stylesheet" href="/cms-assets/tokens.css"><style>
  #zveno-draft-preview {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8, .5rem) var(--space-24, 1.5rem);
    padding: var(--space-12, .75rem) var(--space-24, 1.5rem);
    background: var(--blue-soft, Canvas);
    color: var(--ink, CanvasText);
    border-bottom: 1px solid var(--line, currentColor);
    font-family: Onest, system-ui, sans-serif;
  }
  #zveno-draft-preview a {
    display: inline-flex;
    align-items: center;
    min-height: var(--control-admin, 2.75rem);
    color: var(--link, LinkText);
    text-decoration: underline;
  }
  #zveno-draft-preview a:focus-visible {
    outline: 3px solid var(--focus, Highlight);
    outline-offset: 3px;
  }
</style>`;

export function registerDraftPreview(app: FastifyInstance, context: PublicModuleContext, store: EntryStore, blocks: BlockRegistry, config: PublicStoreConfig) {
  const { locales, defaultLocale, types } = config;
  const settings = new PostgresPublicContentStore(context.db as Database, config);
  const feedPaths = new Set(['/rss.xml', ...locales.filter((locale) => locale !== defaultLocale).map((locale) => `/${locale}/rss.xml`)]);
  app.get<{ Params: { id: string } }>('/preview/cms/:id', {
    onRequest: async (_request, reply) => {
      reply.headers({
        'cache-control': 'private, no-store',
        vary: 'Cookie',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'no-referrer',
      });
    },
  }, async (request, reply) => {
    const notFound = () => reply.code(404).send('Страница не найдена');
    const user = await context.auth.sessionUser(request);
    const id = Number(request.params.id);
    if (!user || !/^\d+$/.test(request.params.id) || id < 1 || id > 2147483647) return notFound();
    const entry = await store.findById(id);
    if (!entry || !locales.includes(entry.locale) || (types && !types.includes(entry.type)) || (!roleAtLeast(user.role, 'editor') &&
      (user.role !== 'author' || entry.authorId !== user.id || entry.status !== 'draft'))) return notFound();

    const { locale } = entry;
    const theme = await context.public.forRequest(request);
    const siteData = await settings.siteData(locale);
    const rendered = await renderCms(entry.type === 'post' ? 'cms/post' : 'cms/page', {
      entry: await prepareEntryForRender(entry, { blocks, media: context.media, locale, log: app.log }),
      site: context.site,
      settings: siteData.values, menus: siteData.menus,
      locale,
      assetBase: theme.assetBase,
      blockVersions: Object.fromEntries(blocks.describe().map((block) => [block.name, block.version])),
      translations: [],
    }, theme);
    const banner = `<aside id="zveno-draft-preview" aria-label="Предпросмотр черновика"><strong>Предпросмотр черновика</strong> <a href="${escapeHtml(adminEntryPath(entry.type, entry.id))}">Вернуться в редактор</a></aside>`;
    return sendCmsHtml(reply, locale, {
      head: stripPublicSeoHead(stripDiscoveryLinks(rendered.head, feedPaths)) + previewStyles,
      body: banner + stripDiscoveryLinks(rendered.body, feedPaths),
    });
  });
}
