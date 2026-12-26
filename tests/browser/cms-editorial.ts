import assert from 'node:assert/strict';
import type { Page, Request } from 'playwright';
import { withBuilder } from '../../modules/builder/src/index.ts';
import type { EntryDetails, TermInfo, TypesResponse } from '../../modules/cms/admin/lib/types.ts';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { collectBlocks, describeCatalog } from '../../packages/block-kit/src/catalog.ts';
import { openAdmin } from './admin-fixture.ts';

const createdAt = '2026-01-01T00:00:00.000Z';
const media = {
  id: 1, url: '/real-estate/images/sea.jpg', width: 800, height: 600, mime: 'image/jpeg', size: 54000,
  originalName: 'sea.jpg', alt: {}, uploadedBy: 1, createdAt, variants: [],
};
const types: TypesResponse = {
  locales: ['ru', 'en'], defaultLocale: 'ru', types: [{ name: 'post', label: 'Запись', fields: [] }],
  taxonomies: [{ name: 'category', hierarchical: true, contentTypes: ['post'] }, { name: 'tag', hierarchical: false, contentTypes: ['post'] }],
};

function fixture(visual: boolean, width: number) {
  const cms = createCmsModule();
  const modules = visual ? withBuilder([cms]) : [cms];
  const catalog = describeCatalog(collectBlocks([cms]));
  const blocks = catalog.map(({ key, label, version, fields }) => ({ name: key.slice('cms/'.length), label, version, fields }));
  const terms: TermInfo[] = [
    { id: 1, name: 'Новости', taxonomy: 'category', slug: 'news', locale: 'ru', parentId: null, translationGroup: 'news' },
    { id: 2, name: 'Местные новости', taxonomy: 'category', slug: 'local', locale: 'ru', parentId: 1, translationGroup: 'local' },
    { id: 3, name: 'News', taxonomy: 'category', slug: 'news', locale: 'en', parentId: null, translationGroup: 'news' },
  ];
  const postPath = '/api/cms/entries/1';
  let post: EntryDetails;
  let translation: EntryDetails;
  const revision = {
    id: 1, entryId: 1, version: 1, createdAt, action: 'create', authorId: 1,
    snapshot: { schemaVersion: 1, title: 'Прежний заголовок', slug: 'anons', data: {}, blocks: [], seo: { noindex: false }, termIds: [] },
  };

  const admin = openAdmin({
    modules, width, path: '/admin/cms/entries/new',
    respond(request, key) {
      switch (key) {
        case 'GET /api/auth/session': return { json: { user: {
          id: 1, email: 'editor@example.test', role: 'editor',
          permissions: ['entries.edit', 'entries.publish', 'terms.manage', 'revisions.read', 'media.read'],
        }, csrfToken: 'browser-test-token' } };
        case 'GET /api/cms/types': return { json: types };
        case 'GET /api/cms/blocks': return { json: { blocks } };
        case 'GET /api/cms/canvas': return { json: { blocks: catalog } };
        case 'GET /api/media': return { json: { items: [media], total: 1, page: 1, perPage: 24 } };
        case 'GET /api/media/1': return { json: media };
        case 'POST /api/cms/entries':
          post = { ...request.postDataJSON(), id: 1, updatedAt: createdAt, authorId: 1, status: 'draft', translations: [], publicPath: '/blog/anons' };
          return { status: 201, json: post };
        case `GET ${postPath}`: return { json: post };
        case `POST ${postPath}/preview`: return { json: { html: '<!doctype html><title>Предпросмотр</title><p>Запись</p>' } };
        case `GET ${postPath}/revisions`: return { json: { items: [revision], page: 1, perPage: 20, total: 1 } };
        case `GET ${postPath}/revisions/1`: return { json: revision };
        case `POST ${postPath}/revisions/1/restore`:
          post = { ...post, ...revision.snapshot, updatedAt: '2026-01-01T00:00:01.000Z' };
          return { json: post };
        case `POST ${postPath}/translations`:
          translation = { ...post, ...request.postDataJSON(), id: 2 };
          return { status: 201, json: translation };
        case 'GET /api/cms/entries/2': return { json: translation };
        case 'GET /api/cms/terms': {
          const query = new URL(request.url()).searchParams;
          return { json: { items: terms.filter((term) => term.locale === query.get('locale') && term.taxonomy === query.get('taxonomy')) } };
        }
        case 'GET /api/cms/terms/4': return { json: terms.find(({ id }) => id === 4) };
        case 'POST /api/cms/terms': {
          const term = { ...request.postDataJSON(), id: 4, translationGroup: 'review' } as TermInfo;
          terms.push(term);
          return { status: 201, json: term };
        }
        case 'POST /api/cms/terms/4/translations': {
          const term = { ...request.postDataJSON(), id: 5, taxonomy: 'tag', translationGroup: 'review' } as TermInfo;
          terms.push(term);
          return { status: 201, json: term };
        }
      }
    },
  });
  return admin;
}

const posted = (page: Page, path: string) => page.waitForRequest((request: Request) =>
  request.method() === 'POST' && new URL(request.url()).pathname === path);

async function checkPost(page: Page, visual: boolean) {
  const title = page.getByRole('textbox', { name: 'Заголовок записи' });
  const language = page.getByRole('combobox', { name: 'Язык' });
  const category = page.getByRole('checkbox', { name: 'Местные новости' });
  const noindex = page.getByRole('checkbox', { name: 'Не индексировать' });
  const socialImage = page.getByRole('group', { name: 'Картинка для соцсетей' });
  const visualEditor = page.getByRole('button', { name: 'Визуальный редактор' });

  await title.fill('Анонс');
  await category.press('Space');
  assert.ok(await category.isChecked());
  await language.selectOption('en');
  await page.getByRole('checkbox', { name: 'News', exact: true }).waitFor();
  await language.selectOption('ru');
  await category.waitFor();
  assert.equal(await category.isChecked(), false);
  await category.press('Space');
  await noindex.press('Space');
  await socialImage.getByRole('button', { name: 'Выбрать из медиатеки' }).press('Enter');
  const picker = page.getByRole('dialog', { name: 'Выбрать картинку' });
  await picker.getByRole('button', { name: /sea\.jpg/ }).click();
  await picker.getByRole('button', { name: 'Выбрать', exact: true }).press('Enter');
  await picker.waitFor({ state: 'hidden' });
  await socialImage.getByText('sea.jpg', { exact: true }).waitFor();
  assert.equal(await visualEditor.count(), 0);

  const creation = posted(page, '/api/cms/entries');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  const payload = (await creation).postDataJSON();
  assert.equal(payload.type, 'post');
  assert.equal(payload.slug, 'anons');
  assert.deepEqual(payload.termIds, [2]);
  assert.deepEqual(payload.seo, { noindex: true, imageMediaId: 1 });
  await page.waitForURL(/\/admin\/cms\/entries\/1$/);
  await socialImage.getByText('sea.jpg', { exact: true }).waitFor();
  assert.ok(await noindex.isChecked());
  assert.ok(await category.isChecked());

  if (visual) {
    await visualEditor.press('Enter');
    const canvas = page.getByRole('dialog', { name: 'Анонс' });
    await canvas.getByRole('button', { name: '← Обычный редактор' }).waitFor();
    await page.keyboard.press('Escape');
    await canvas.waitFor({ state: 'hidden' });
    assert.ok(await category.isChecked());
  } else {
    assert.equal(await visualEditor.count(), 0);
  }

  await title.fill('Несохранённые изменения');
  await page.getByRole('button', { name: 'История правок' }).press('Enter');
  await page.getByRole('button', { name: 'Версия 1' }).press('Enter');
  await page.getByRole('heading', { name: 'Прежний заголовок' }).waitFor();
  const restore = posted(page, '/api/cms/entries/1/revisions/1/restore');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Восстановить' }).click();
  assert.deepEqual((await restore).postDataJSON(), { expectedUpdatedAt: createdAt });
  await page.getByText('Версия восстановлена', { exact: true }).waitFor();
  assert.equal(await title.inputValue(), 'Прежний заголовок');
  assert.equal(await noindex.isChecked(), false);
  assert.equal(await category.isChecked(), false);

  await page.getByRole('button', { name: 'Создать перевод' }).press('Enter');
  const translatedSlug = page.getByRole('textbox', { name: 'Адрес перевода (EN)' });
  await translatedSlug.fill('announcement');
  const translation = posted(page, '/api/cms/entries/1/translations');
  await translatedSlug.press('Enter');
  assert.deepEqual((await translation).postDataJSON(), { locale: 'en', slug: 'announcement' });
  await page.waitForURL(/\/admin\/cms\/entries\/2$/);
  await page.getByRole('checkbox', { name: 'News', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Адрес', exact: true }).inputValue(), 'announcement');
}

async function checkTerms(page: Page) {
  await page.goto(new URL('/admin/cms/terms', page.url()).href);
  await page.getByRole('link', { name: 'Местные новости' }).waitFor();
  await page.getByRole('combobox', { name: 'Таксономия' }).selectOption('tag');
  await page.getByRole('link', { name: 'Добавить термин' }).click();
  await page.getByRole('textbox', { name: 'Название' }).fill('Обзор');
  const creation = posted(page, '/api/cms/terms');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  assert.deepEqual((await creation).postDataJSON(), { name: 'Обзор', slug: 'obzor', parentId: null, locale: 'ru', taxonomy: 'tag' });
  await page.getByRole('link', { name: 'Обзор' }).click();
  await page.getByRole('link', { name: 'Добавить перевод' }).click();
  await page.waitForURL(/\/terms\/4\/translate$/);
  await page.goto(`${page.url()}/`);
  assert.equal(await page.getByRole('textbox', { name: 'Название' }).inputValue(), '');
  await page.getByRole('textbox', { name: 'Название' }).fill('Review');
  const translation = posted(page, '/api/cms/terms/4/translations');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  assert.deepEqual((await translation).postDataJSON(), { name: 'Review', slug: 'review', parentId: null, locale: 'en' });
  await page.getByRole('link', { name: 'Review' }).waitFor();
}

for (const [visual, width] of [[false, 390], [true, 1440]] as const) {
  const { page, close } = await fixture(visual, width);
  try {
    await checkPost(page, visual);
    if (visual) await checkTerms(page);
  } finally {
    await close();
  }
  console.log(`CMS editorial UI passed at ${width}px`);
}
