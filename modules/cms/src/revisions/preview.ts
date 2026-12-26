import { stripPublicSeoHead } from '../../../../packages/theme-kit/src/head.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../../../../packages/db/src/index.ts';
import { ApiError, MAX_DB_INTEGER, roleAtLeast, type AuthUser, type PublicModuleContext } from '../../../../packages/module-kit/src/index.ts';
import { escapeHtml } from '../../../../packages/theme-kit/src/index.ts';
import type { BlockRegistry } from '../blocks/registry.ts';
import type { PublicStoreConfig } from '../public/store.ts';
import type { EntryRecord, EntryStore } from '../entries/store.ts';
import { adminEntryPath, isReservedPageSlug, slugPattern } from '../paths.ts';
import { cmsDocument, renderCms, sendCmsHtml } from '../public/render.ts';
import { createSiteService } from '../site/service.ts';
import { PostgresSiteEntryReader } from '../site/store-postgres.ts';
import { fromCanvas } from '../builder-adapter.ts';
import { blockSchema, contentTypes, schemaForType } from '../config.ts';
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

async function accessibleEntry(
  user: AuthUser | null, store: EntryStore, config: PublicStoreConfig, rawId: string,
) {
  const id = Number(rawId);
  if (!user || !/^\d+$/.test(rawId) || id < 1 || id > MAX_DB_INTEGER) return null;
  const entry = await store.findById(id);
  if (!entry || !config.locales.includes(entry.locale) || (config.types && !config.types.includes(entry.type))) return null;
  if (!roleAtLeast(user.role, 'editor') && (user.role !== 'author' || entry.authorId !== user.id || entry.status !== 'draft')) {
    return null;
  }
  return entry;
}

async function renderPreview(
  request: FastifyRequest, context: PublicModuleContext, blocks: BlockRegistry, config: PublicStoreConfig,
  entry: EntryRecord, previewIds?: readonly string[],
) {
  const { locale } = entry;
  const { locales, defaultLocale } = config;
  const feedPaths = new Set(['/rss.xml', ...locales.filter((code) => code !== defaultLocale).map((code) => `/${code}/rss.xml`)]);
  const theme = await context.public.forRequest(request);
  const siteData = await createSiteService({
    settings: context.settings, entries: new PostgresSiteEntryReader(context.db as Database, config.types), ...config,
  }).resolve(locale);
  const prepared = await prepareEntryForRender(entry, { blocks, media: context.media, locale, log: request.log });
  if (previewIds) prepared.blocks = prepared.blocks.map((block, i) => ({ ...block, previewId: previewIds[i] }));
  const rendered = await renderCms(entry.type === 'post' ? 'cms/post' : 'cms/page', {
    entry: prepared,
    site: context.site,
    settings: siteData.values, menus: siteData.menus,
    locale,
    assetBase: theme.assetBase,
    blockVersions: Object.fromEntries(blocks.describe().map((block) => [block.name, block.version])),
    translations: [],
  }, theme);
  return {
    head: stripPublicSeoHead(stripDiscoveryLinks(rendered.head, feedPaths)) + (previewIds
      ? `<link rel="stylesheet" href="${escapeHtml(theme.assetBase)}/builder.css">` : previewStyles),
    body: stripDiscoveryLinks(rendered.body, feedPaths),
  };
}

const privateHeaders = {
  'cache-control': 'private, no-store',
  vary: 'Cookie',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
};

export function registerDraftPreview(
  app: FastifyInstance, context: PublicModuleContext, store: EntryStore, blocks: BlockRegistry, config: PublicStoreConfig,
) {
  app.get<{ Params: { id: string } }>('/preview/cms/:id', {
    onRequest: async (_request, reply) => { reply.headers(privateHeaders); },
  }, async (request, reply) => {
    const entry = await accessibleEntry(await context.auth.sessionUser(request), store, config, request.params.id);
    if (!entry) return reply.code(404).send('Страница не найдена');
    const rendered = await renderPreview(request, context, blocks, config, entry);
    const banner = `<aside id="zveno-draft-preview" aria-label="Предпросмотр черновика"><strong>Предпросмотр черновика</strong> <a href="${escapeHtml(adminEntryPath(entry.type, entry.id))}">Вернуться в редактор</a></aside>`;
    return sendCmsHtml(reply, entry.locale, { head: rendered.head, body: banner + rendered.body });
  });
}

const previewBody = z.strictObject({
  title: z.string().trim().max(300),
  slug: z.string().max(200).regex(slugPattern).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  document: z.strictObject({
    schemaVersion: z.literal(1),
    roots: z.array(blockSchema.extend({ id: z.uuid(), type: z.string().startsWith('cms/').min(5) }).strict()),
  }),
});

export function registerCanvasPreview(
  app: FastifyInstance, context: PublicModuleContext, store: EntryStore, blocks: BlockRegistry, config: PublicStoreConfig,
) {
  app.withTypeProvider<ZodTypeProvider>().post('/api/cms/entries/:id/preview', {
    onRequest: context.auth.requirePermission('entries.edit'),
    onSend: async (_request, reply, payload) => {
      reply.headers(privateHeaders);
      return payload;
    },
    schema: { params: z.object({ id: z.string() }), body: previewBody },
  }, async (request) => {
    const entry = await accessibleEntry(request.user, store, config, request.params.id);
    if (!entry) throw new ApiError(404, 'not_found', 'Запись не найдена.');
    const { document, title, slug = entry.slug } = request.body;
    if (entry.type === 'page' && isReservedPageSlug(slug, config.locales)) {
      throw new ApiError(400, 'validation_failed', 'Этот адрес занят разделом сайта.');
    }
    const definition = contentTypes.find(({ name }) => name === entry.type);
    const checkedData = definition && schemaForType(definition).safeParse(request.body.data ?? entry.data);
    if (!checkedData?.success) throw new ApiError(400, 'validation_failed', 'Проверьте поля записи.');
    const ids = document.roots.map(({ id }) => id);
    if (new Set(ids).size !== ids.length) throw new ApiError(400, 'validation_failed', 'Идентификаторы блоков повторяются.');
    const checked = blocks.validate(fromCanvas(document), { unchanged: entry.blocks });
    if (Object.keys(checked.errors).length) {
      throw new ApiError(400, 'validation_failed', 'Проверьте поля блоков.', checked.errors);
    }
    // A missing component or future version can only be echoed from this entry.
    for (const [index, block] of checked.blocks.entries()) {
      if (!checked.skipped.has(index) && blocks.get(block.type)?.version !== block.version) {
        throw new ApiError(400, 'validation_failed', 'Неизвестный блок изменён.');
      }
    }
    const rendered = await renderPreview(request, context, blocks, config, {
      ...entry, title, slug, data: checkedData.data, blocks: checked.blocks,
    }, ids);
    return { html: cmsDocument(entry.locale, rendered) };
  });
}
