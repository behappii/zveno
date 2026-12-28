import assert from 'node:assert/strict';
import type { Page, Request } from 'playwright';
import type { EntryDetails, TypesResponse } from '../../modules/cms/admin/lib/types.ts';
import { editorial } from '../../modules/cms/src/editorial.ts';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { collectBlocks, describeCatalog } from '../../packages/block-kit/src/catalog.ts';
import type { BuilderDocument } from '../../packages/block-kit/src/document.ts';
import { openAdmin } from './admin-fixture.ts';

const base = '/admin/cms/content/product';
const endpoint = '/api/cms/entries';
const product = {
  name: 'product', label: 'Товар', path: '/products/:slug',
  fields: [{ name: 'price', label: 'Цена', type: 'number', required: true }],
} as const;
const types: TypesResponse = {
  locales: ['ru', 'en'], defaultLocale: 'ru', taxonomies: [],
  types: [{ ...product, fields: [...product.fields] }],
};

function renderPreview(request: Request) {
  const { document } = request.postDataJSON() as { document: BuilderDocument };
  const body = document.roots.map(({ id }) => `<section data-builder-id="${id}"><h2>Первый экран</h2></section>`).join('');
  return { html: `<!doctype html><meta charset="utf-8">${body}` };
}

function fixture(width: number) {
  const cms = createCmsModule({
    entryExtension: { ...editorial, contentTypes: [...editorial.contentTypes, product] },
  });
  const blocks = describeCatalog(collectBlocks([cms]));
  let original: EntryDetails;
  let translation: EntryDetails;
  const updatedAt = '2026-01-01T00:00:00.000Z';

  return openAdmin({
    modules: [cms], path: base, width,
    respond(request, key) {
      switch (key) {
        case 'GET /api/auth/session': return { json: {
          user: { id: 1, email: 'editor@example.test', role: 'editor', permissions: ['entries.edit', 'entries.publish'] },
          csrfToken: 'browser-test-token',
        } };
        case 'GET /api/cms/types': return { json: types };
        case 'GET /api/cms/canvas': return { json: { blocks } };
        case 'POST /api/cms/preview/product':
        case `POST ${endpoint}/1/preview`:
        case `POST ${endpoint}/2/preview`: return { json: renderPreview(request) };
        case `GET ${endpoint}`: {
          const query = new URL(request.url()).searchParams;
          const items = [original, translation].filter((entry) => entry?.type === query.get('type') && entry.locale === query.get('locale'));
          return { json: { items, total: items.length, page: 1, perPage: 20 } };
        }
        case `POST ${endpoint}`:
          original = {
            ...request.postDataJSON(), id: 1, updatedAt, authorId: 1, status: 'draft', translations: [],
            publicPath: '/products/stol', publishedRevisionId: null, hasUnpublishedChanges: false,
          };
          return { status: 201, json: original };
        case `GET ${endpoint}/1`: return { json: original };
        case `PATCH ${endpoint}/1`:
          original = { ...original, ...request.postDataJSON(), updatedAt: '2026-01-01T00:00:01.000Z' };
          return { json: original };
        case `POST ${endpoint}/1/publish`:
          original = { ...original, status: 'published', publishedRevisionId: 1 };
          return { json: original };
        case `POST ${endpoint}/1/translations`:
          translation = {
            ...original, ...request.postDataJSON(), id: 2, status: 'draft', publishedRevisionId: null,
            publicPath: '/en/products/table', translations: [{ id: 1, locale: 'ru', status: 'published' }],
          };
          original.translations = [{ id: 2, locale: 'en', status: 'draft' }];
          return { status: 201, json: translation };
        case `GET ${endpoint}/2`: return { json: translation };
      }
    },
  });
}

function requested(page: Page, method: string, pathname: string) {
  return page.waitForRequest((request) => request.method() === method && new URL(request.url()).pathname === pathname);
}

async function checkProduct(page: Page) {
  const openedPaths: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) openedPaths.push(new URL(frame.url()).pathname);
  });
  const toolbar = page.locator('.zv-toolbar');
  const settings = page.getByRole('button', { name: 'Настройки материала' });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const title = page.getByRole('textbox', { name: 'Заголовок материала' });
  const price = page.getByRole('textbox', { name: 'Цена' });
  const seoTab = page.getByRole('button', { name: 'SEO', exact: true });
  const searchPreview = page.getByRole('group', { name: 'Вид в поиске' });

  await toolbar.getByRole('heading', { name: 'Товар', exact: true }).waitFor();
  await page.locator(`nav a[href="${base}"]`).waitFor({ state: 'attached' });
  await toolbar.getByRole('link', { name: 'Создать материал' }).press('Enter');
  await page.waitForURL((url) => url.pathname === `${base}/new`);
  await title.fill('Стол');
  await page.locator('.entry-url').filter({ hasText: '/products/' }).waitFor();
  await settings.press('Enter');
  await price.fill('125,50');
  await seoTab.press('Enter');
  await searchPreview.getByText(/\/products\/stol$/).waitFor();
  await page.getByRole('textbox', { name: 'Заголовок для поиска' }).fill('Деревянный стол');
  await page.keyboard.press('Escape');

  const canvas = page.getByRole('region', { name: 'Холст' });
  await canvas.getByRole('button', { name: 'Добавить блок' }).press('Enter');
  const preview = requested(page, 'POST', '/api/cms/preview/product');
  await page.getByRole('button', { name: 'Первый экран', exact: true }).press('Enter');
  assert.partialDeepStrictEqual((await preview).postDataJSON(), {
    slug: 'stol', data: { price: 125.5 }, document: { roots: [{ type: 'cms/hero' }] },
  });
  await page.frameLocator('iframe[title="Предпросмотр страницы"]').getByRole('button', { name: 'Первый экран' }).waitFor();

  const creation = requested(page, 'POST', endpoint);
  await save.press('Enter');
  assert.partialDeepStrictEqual((await creation).postDataJSON(), {
    type: 'product', locale: 'ru', title: 'Стол', slug: 'stol', data: { price: 125.5 },
    seo: { title: 'Деревянный стол' }, blocks: [{ type: 'hero', version: 1 }],
  });
  await page.waitForURL((url) => url.pathname === `${base}/1`);
  await settings.press('Enter');
  assert.equal(await price.inputValue(), '125.5');
  await price.fill('130');
  await page.keyboard.press('Escape');
  const saving = requested(page, 'PATCH', `${endpoint}/1`);
  await save.press('Enter');
  assert.partialDeepStrictEqual((await saving).postDataJSON(), { data: { price: 130 } });
  await page.getByRole('status').filter({ hasText: 'Сохранено' }).waitFor();
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).press('Enter');
  await settings.press('Enter');
  const published = page.getByRole('link', { name: 'Открыть на сайте' });
  await published.waitFor();
  assert.equal(await published.getAttribute('href'), '/products/stol');

  await page.getByRole('button', { name: 'Создать перевод' }).press('Enter');
  const slug = page.getByRole('textbox', { name: 'Адрес перевода (EN)' });
  const translation = requested(page, 'POST', `${endpoint}/1/translations`);
  await slug.fill('table');
  await slug.press('Enter');
  assert.deepEqual((await translation).postDataJSON(), { locale: 'en', slug: 'table' });
  await page.waitForURL((url) => url.pathname === `${base}/2`);
  await page.locator('.entry-url').filter({ hasText: '/en/products/' }).waitFor();
  await settings.press('Enter');
  const original = page.getByRole('link', { name: 'Открыть перевод' });
  await original.waitFor();
  assert.equal(await original.getAttribute('href'), `${base}/1`);
  await seoTab.press('Enter');
  await searchPreview.getByText(/\/en\/products\/table$/).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Товар', exact: true }).press('Enter');
  await page.waitForURL((url) => url.pathname === base && url.searchParams.get('locale') === 'en');
  const row = page.getByRole('link', { name: 'Стол', exact: true });
  await row.waitFor();
  assert.equal(await row.getAttribute('href'), `${base}/2`);
  await row.press('Enter');
  await page.waitForURL((url) => url.pathname === `${base}/2`);
  assert.ok(openedPaths.every((pathname) => pathname === base || pathname.startsWith(`${base}/`)), openedPaths.join(', '));

  await page.goto(new URL('/admin/cms/entries/2', page.url()).href);
  await page.waitForURL((url) => url.pathname === `${base}/2`);
  await title.waitFor();
}

for (const width of [390, 1440]) {
  const { page, close } = await fixture(width);
  try {
    await checkProduct(page);
  } finally {
    await close();
  }
  console.log(`CMS additional content type passed at ${width}px`);
}
