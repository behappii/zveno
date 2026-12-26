import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { chromium, type Browser, type Page, type Request } from 'playwright';
import { build } from 'vite';
import { properties } from '../../examples/real-estate/data.ts';
import { registerPropertyPhotos } from '../../examples/real-estate/photos.ts';
import { siteConfig } from '../../examples/real-estate/site.config.ts';
import type { CatalogResponse } from '../../modules/builder/admin/pages.ts';
import type { DraftInput } from '../../modules/builder/admin/session.ts';
import type { DocumentRecord } from '../../modules/builder/src/store.ts';
import type { EntryDetails, TypesResponse } from '../../modules/cms/admin/lib/types.ts';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { adminViteConfig } from '../../packages/admin/src/build/config.ts';
import type { MediaItem, MediaPageResult } from '../../packages/admin/src/lib/media.ts';
import type { Session } from '../../packages/admin/src/lib/session.ts';
import { collectBlocks, describeCatalog } from '../../packages/block-kit/src/catalog.ts';
import type { BuilderDocument } from '../../packages/block-kit/src/document.ts';
import { registerAdmin } from '../../packages/kernel/src/admin-static.ts';
import type { ModuleDefinition } from '../../packages/module-kit/src/index.ts';

type Mode = 'page' | 'template' | 'cms' | 'cms-new';

const session: Session = {
  user: {
    id: 1, email: 'editor@example.test', role: 'admin',
    permissions: ['builder.edit', 'builder.publish', 'entries.edit', 'entries.publish', 'media.read'],
  },
  csrfToken: 'browser-test-token',
};

const builderPath = '/api/builder/documents/1';
const cmsPath = '/api/cms/entries/1';
const locales = { locales: ['ru'], defaultLocale: 'ru' };
const samples = properties.filter(({ slug }) => slug === 'sea' || slug === 'park');
const pageRecord: DocumentRecord = {
  id: 1, kind: 'page', key: 'preview', locale: 'ru', title: 'Пробная страница',
  revision: 1, publishedRevision: 1,
  document: {
    schemaVersion: 1,
    roots: [
      {
        id: '00000000-0000-4000-8000-000000000004', type: 'builder/section', version: 1, props: {},
        children: [
          { id: '00000000-0000-4000-8000-000000000001', type: 'builder/heading', version: 1, props: { text: 'Первый блок' } },
          { id: '00000000-0000-4000-8000-000000000002', type: 'builder/text', version: 1, props: { text: 'Второй блок. '.repeat(950) } },
        ],
      },
    ],
  },
};
const templateRecord: DocumentRecord = {
  ...pageRecord, kind: 'template', key: 'real-estate/property', title: 'Шаблон квартиры',
  document: {
    schemaVersion: 1,
    roots: [
      { id: '00000000-0000-4000-8000-000000000003', type: 'real-estate/price', version: 1, props: {} },
    ],
  },
};
const media: MediaItem = {
  id: 1, url: '/real-estate/images/sea.jpg', width: 800, height: 600, mime: 'image/jpeg', size: 54000,
  originalName: 'sea.jpg', alt: { ru: 'У моря' }, uploadedBy: 1,
  createdAt: '2026-01-01T00:00:00.000Z', variants: [],
};
const cmsRecord: EntryDetails = {
  id: 1, type: 'page', locale: 'ru', slug: 'preview', status: 'draft', title: 'Страница CMS',
  updatedAt: media.createdAt, translations: [], seo: { noindex: false }, data: {}, authorId: 1,
  publicPath: '/preview', publishedRevisionId: null, hasUnpublishedChanges: false,
  blocks: [{ type: 'image', version: 2, props: { image: { mediaId: media.id }, alt: 'У моря' } }],
};

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function preview(request: Request) {
  const { document, slug } = request.postDataJSON() as { document: BuilderDocument; slug?: string };
  const property = samples.find(item => item.slug === slug);
  // Canvas uses the posted block IDs for selection, including IDs assigned by the CMS editor.
  function renderBlock({ id, type, props, children }: BuilderDocument['roots'][number]): string {
    const text = escapeHtml(String(props.text ?? ''));
    const content = {
      'builder/section': children?.map(renderBlock).join(''),
      'builder/heading': `<h2>${text}</h2>`,
      'builder/text': `<p>${text}</p>`,
      'real-estate/price': property ? `<p>${property.title}: ${property.price.toLocaleString('ru-RU')} ₽</p>` : '',
      'cms/hero': `<h2>${escapeHtml(String(props.title || 'Первый экран'))}</h2>`,
      'cms/image': `<img src="${media.url}" alt="${media.alt.ru}" width="240">`,
    }[type];
    return `<section data-builder-id="${escapeHtml(id)}">${content ?? ''}</section>`;
  }
  const blocks = document.roots.map(renderBlock).join('');
  return { html: `<!doctype html><html lang="ru"><meta charset="utf-8"><body>${blocks}</body></html>` };
}

function apiResponses(mode: Mode, modules: readonly ModuleDefinition[]) {
  const responses = new Map<string, unknown>([['GET /api/auth/session', session]]);
  if (mode === 'cms' || mode === 'cms-new') {
    const canvas = describeCatalog(collectBlocks(modules.filter(({ name }) => name === 'cms')));
    responses.set('GET /api/cms/canvas', { blocks: canvas });
    responses.set('GET /api/cms/types', {
      ...locales, types: [{ name: 'page', label: 'Страница', fields: [] }], taxonomies: [],
    } satisfies TypesResponse);
    responses.set(`GET ${cmsPath}`, cmsRecord);
    responses.set(`GET /api/media/${media.id}`, media);
    responses.set('GET /api/media', { locales: locales.locales, items: [media], total: 1, page: 1, perPage: 24 } satisfies MediaPageResult);
  } else {
    responses.set(`GET ${builderPath}`, mode === 'page' ? pageRecord : templateRecord);
    responses.set('GET /api/builder/catalog', {
      ...locales, blocks: describeCatalog(collectBlocks(modules)),
      targets: [{ key: 'real-estate/property', label: 'Квартира', path: '/properties/:slug' }],
    } satisfies CatalogResponse);
    responses.set('GET /api/builder/targets/real-estate/property/samples', {
      samples: samples.map(({ slug, title }) => ({ slug, label: title })),
    });
  }
  return responses;
}

type ApiResponse = { json?: unknown; status?: number };

export async function openAdmin(options: {
  modules: readonly ModuleDefinition[];
  path: string;
  width: number;
  hasTouch?: boolean;
  respond: (request: Request, key: string) => ApiResponse | undefined;
}): Promise<{ page: Page; close: () => Promise<void> }> {
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-browser-admin-'));
  const server = Fastify();
  let browser: Browser | undefined;
  const errors: string[] = [];

  async function close() {
    try {
      await browser?.close();
    } finally {
      try {
        await server.close();
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    }
    assert.deepEqual(errors, [], 'Browser fixture reported errors');
  }

  try {
    await build({ ...adminViteConfig({ modules: options.modules, outDir }), logLevel: 'error' });
    registerAdmin(server, outDir);
    registerPropertyPhotos(server);
    const origin = await server.listen({ host: '127.0.0.1', port: 0 });
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    const page = await browser.newPage({ viewport: { width: options.width, height: 900 }, hasTouch: options.hasTouch });
    page.setDefaultTimeout(5000);

    page.on('pageerror', error => errors.push(error.message));
    await page.exposeBinding('reportCspViolation', (_source, violation: string) => { errors.push(violation); });
    await page.addInitScript(() => {
      const fixtureWindow = window as Window & { reportCspViolation?: (violation: string) => Promise<void> };
      window.addEventListener('securitypolicyviolation', ({ effectiveDirective, blockedURI }) => {
        void fixtureWindow.reportCspViolation?.(`CSP: ${effectiveDirective} blocked ${blockedURI}`);
      });
    });

    await page.route(`${origin}/api/**`, async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const key = `${request.method()} ${path}`;
      const response = options.respond(request, key);
      if (response) return route.fulfill(response);
      errors.push(`Unexpected API request: ${key}`);
      return route.fulfill({ status: 501, json: { error: { code: 'fixture', message: key } } });
    });

    const response = await page.goto(origin + options.path);
    assert.ok(response && response.ok(), 'Fastify did not serve the admin HTML');
    assert.match((await response.headerValue('content-security-policy')) ?? '', /default-src 'self'/);
    return { page, close };
  } catch (error) {
    try {
      await close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], 'Could not open the admin');
    }
    throw error;
  }
}

export async function openEditor(mode: Mode, width: number): Promise<{ page: Page; close: () => Promise<void> }> {
  const cms = mode === 'cms' || mode === 'cms-new';
  const modules = cms ? [createCmsModule()] : siteConfig.modules;
  const responses = apiResponses(mode, modules);
  const previewPath = (cms ? cmsPath : builderPath) + '/preview';
  const admin = await openAdmin({
    modules, width, hasTouch: cms,
    path: cms ? `/admin/cms/pages/${mode === 'cms-new' ? 'new' : 1}` : '/admin/builder/pages/1',
    respond(request, key) {
      if (key === `POST ${previewPath}`) return { json: preview(request) };
      if (mode === 'cms-new' && key === 'POST /api/cms/preview/page') return { json: preview(request) };
      if (mode === 'cms-new' && key === 'POST /api/cms/entries') {
        const entry = { ...cmsRecord, ...request.postDataJSON() } as EntryDetails;
        responses.set(`GET ${cmsPath}`, entry);
        responses.set('GET /api/cms/entries', { items: [entry], page: 1, perPage: 20, total: 1 });
        return { status: 201, json: entry };
      }
      if (mode === 'page' && key === `PUT ${builderPath}/draft`) {
        const { document, title, expectedRevision } = request.postDataJSON() as DraftInput;
        return { json: { ...pageRecord, document, title, revision: expectedRevision + 1 } };
      }
      if (responses.has(key)) return { json: responses.get(key) };
    },
  });
  try {
    if (mode === 'cms-new') {
      await admin.page.getByText('Начните с первого блока', { exact: true }).waitFor();
    } else {
      await admin.page.frameLocator('iframe[title="Предпросмотр страницы"]').getByRole('button').first().waitFor();
    }
    return admin;
  } catch (error) {
    try {
      await admin.close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], 'Could not open the editor');
    }
    throw error;
  }
}
