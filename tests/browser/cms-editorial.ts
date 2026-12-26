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

function fixture(includeBuilder: boolean, width: number, role: 'editor' | 'author' = 'editor') {
  const cms = createCmsModule();
  const modules = includeBuilder ? withBuilder([cms]) : [cms];
  const catalog = describeCatalog(collectBlocks([cms]));
  const terms: TermInfo[] = [
    { id: 1, name: 'Новости', taxonomy: 'category', slug: 'news', locale: 'ru', parentId: null, translationGroup: 'news' },
    { id: 2, name: 'Местные новости', taxonomy: 'category', slug: 'local', locale: 'ru', parentId: 1, translationGroup: 'local' },
    { id: 3, name: 'News', taxonomy: 'category', slug: 'news', locale: 'en', parentId: null, translationGroup: 'news' },
    { id: 6, name: 'Обновления', taxonomy: 'tag', slug: 'updates', locale: 'ru', parentId: null, translationGroup: 'updates' },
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
          id: 1, email: 'editor@example.test', role,
          permissions: role === 'editor'
            ? ['entries.edit', 'entries.publish', 'terms.manage', 'revisions.read', 'media.read']
            : ['entries.edit', 'media.read'],
        }, csrfToken: 'browser-test-token' } };
        case 'GET /api/cms/types': return { json: types };
        case 'GET /api/cms/canvas': return { json: { blocks: catalog } };
        case 'POST /api/cms/preview/post': return { json: { html: '<p>Предпросмотр записи</p>' } };
        case 'GET /api/media': return { json: { items: [media], total: 1, page: 1, perPage: 24 } };
        case 'GET /api/media/1': return { json: media };
        case 'POST /api/cms/entries':
          post = {
            ...request.postDataJSON(), id: 1, updatedAt: createdAt, authorId: 1, status: 'draft',
            translations: [], publicPath: '/blog/anons', publishedRevisionId: null, hasUnpublishedChanges: false,
          };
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
          assert.equal(role, 'editor');
          const fields = request.postDataJSON() as Pick<TermInfo, 'name' | 'slug' | 'locale' | 'taxonomy' | 'parentId'>;
          if (fields.name === 'Новости') return {
            status: 409, json: { error: { code: 'term_conflict', message: 'Термин с таким адресом или перевод уже существует.' } },
          };
          const id = fields.slug === 'obzor' ? 4 : Math.max(...terms.map((term) => term.id)) + 1;
          const term = { ...fields, id, translationGroup: fields.slug };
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

async function checkEntryTerms(page: Page) {
  const categories = page.getByRole('region', { name: 'Категории', exact: true });
  const tags = page.getByRole('region', { name: 'Теги', exact: true });
  await categories.getByRole('button', { name: 'Добавить категорию' }).press('Enter');
  const name = categories.getByRole('textbox', { name: 'Новая категория' });
  await name.fill('Новости');
  await name.press('Enter');
  await categories.getByRole('alert').getByText('Термин с таким адресом или перевод уже существует.').waitFor();
  assert.equal(await name.inputValue(), 'Новости');
  await name.fill('Релизы');
  const category = posted(page, '/api/cms/terms');
  await name.press('Enter');
  assert.deepEqual((await category).postDataJSON(), { name: 'Релизы', slug: 'relizy', locale: 'ru', taxonomy: 'category', parentId: null });
  const release = categories.getByRole('checkbox', { name: 'Релизы' });
  await release.waitFor();
  assert.ok(await release.isChecked());

  const search = tags.getByRole('searchbox', { name: 'Найти тег' });
  await search.fill('обнов');
  await tags.getByRole('button', { name: 'Обновления', exact: true }).press('Enter');
  const selected = tags.getByRole('button', { name: 'Убрать тег Обновления' });
  await selected.press('Enter');
  await selected.waitFor({ state: 'hidden' });
  await tags.getByRole('button', { name: 'Добавить тег' }).press('Enter');
  const tagName = tags.getByRole('textbox', { name: 'Новый тег' });
  await tagName.fill('Запуск');
  const tag = posted(page, '/api/cms/terms');
  await tagName.press('Enter');
  assert.deepEqual((await tag).postDataJSON(), { name: 'Запуск', slug: 'zapusk', locale: 'ru', taxonomy: 'tag', parentId: null });
  await tags.getByRole('button', { name: 'Убрать тег Запуск' }).waitFor();
}

async function checkPost(page: Page, desktop: boolean) {
  const title = page.getByRole('textbox', { name: 'Заголовок записи' });
  const body = page.getByRole('textbox', { name: 'Текст записи' });
  const back = page.getByRole('link', { name: /Записи/ });
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const settings = page.getByRole('button', { name: 'Настройки записи', exact: true, includeHidden: true });
  const postTab = page.getByRole('button', { name: 'Запись', exact: true });
  const seoTab = page.getByRole('button', { name: 'SEO', exact: true });
  const focus = page.getByRole('button', { name: /Режим фокуса|Выйти из режима фокуса/i });
  const language = page.getByRole('combobox', { name: 'Язык' });
  const category = page.getByRole('checkbox', { name: 'Местные новости' });
  const noindex = page.getByRole('checkbox', { name: 'Не индексировать' });
  const socialImage = page.getByRole('group', { name: 'Картинка для соцсетей' });
  const oldEditors = page.getByRole('button', { name: /Визуальный редактор|Обычный редактор/ });
  const formatted = 'Второй абзац.';
  const bold = body.locator('strong').filter({ hasText: formatted });

  async function showPostSettings() {
    if (await settings.getAttribute('aria-expanded') === 'false') await settings.press('Enter');
    await postTab.press('Enter');
  }

  await body.click();
  const fullWidth = async () => assert.equal((await page.locator('.entry-scroll').boundingBox())?.width, page.viewportSize()!.width);
  if (!desktop) await fullWidth();
  assert.equal(await body.getAttribute('contenteditable'), 'true');
  assert.equal(await back.getAttribute('href'), '/admin/cms/entries');
  assert.equal(await page.getByRole('navigation', { name: 'Разделы админки' }).count(), 0);
  assert.equal(await oldEditors.count(), 0);
  assert.equal(await settings.getAttribute('aria-expanded'), String(desktop));
  await page.keyboard.insertText('Первый абзац.');
  await body.press('Enter');
  await body.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
  await page.keyboard.insertText(formatted);
  await bold.waitFor();
  await focus.press('Enter');
  assert.equal(await focus.getAttribute('aria-pressed'), 'true');
  await back.waitFor({ state: 'hidden' });
  await fullWidth();
  await body.getByText('Первый абзац.', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await back.waitFor();
  assert.equal(await focus.getAttribute('aria-pressed'), 'false');
  await title.fill('Анонс');
  const canvas = page.getByRole('button', { name: 'Открыть блоки на холсте' });
  if (desktop) {
    const preview = posted(page, '/api/cms/preview/post');
    await canvas.click();
    assert.equal((await preview).postDataJSON().document.roots[0].type, 'cms/rich-text');
    await page.getByRole('button', { name: 'К тексту' }).click();
    await bold.waitFor();
  }
  await showPostSettings();
  await category.press('Space');
  assert.ok(await category.isChecked());
  await language.selectOption('en');
  await page.getByRole('checkbox', { name: 'News', exact: true }).waitFor();
  await language.selectOption('ru');
  await category.waitFor();
  assert.equal(await category.isChecked(), false);
  await category.press('Space');
  await checkEntryTerms(page);
  await seoTab.press('Enter');
  await noindex.press('Space');
  await socialImage.getByRole('button', { name: 'Выбрать из медиатеки' }).press('Enter');
  const picker = page.getByRole('dialog', { name: 'Выбрать картинку' });
  await picker.getByRole('button', { name: /sea\.jpg/ }).click();
  await picker.getByRole('button', { name: 'Выбрать', exact: true }).press('Enter');
  await picker.waitFor({ state: 'hidden' });
  await page.getByRole('group', { name: 'Вид в поиске' }).getByText('Анонс', { exact: true }).waitFor();
  await socialImage.getByText('sea.jpg', { exact: true }).waitFor();
  if (!desktop) await page.keyboard.press('Escape');

  const creation = posted(page, '/api/cms/entries');
  await save.click();
  const payload = (await creation).postDataJSON();
  assert.equal(payload.type, 'post');
  assert.equal(payload.slug, 'anons');
  assert.deepEqual(payload.termIds, [2, 7, 8]);
  assert.deepEqual(payload.seo, { noindex: true, imageMediaId: 1 });
  assert.deepEqual(payload.blocks, [{ type: 'rich-text', version: 1, props: { doc: {
    type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Первый абзац.' }] },
      { type: 'paragraph', content: [{ type: 'text', text: formatted, marks: [{ type: 'bold' }] }] },
    ],
  } } }]);
  await page.waitForURL(/\/admin\/cms\/entries\/1$/);
  await bold.waitFor();
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).waitFor();
  assert.equal(await oldEditors.count(), 0);
  await showPostSettings();
  assert.ok(await category.isChecked());
  await page.getByRole('button', { name: 'Убрать тег Запуск' }).waitFor();
  await seoTab.press('Enter');
  await socialImage.getByText('sea.jpg', { exact: true }).waitFor();
  assert.ok(await noindex.isChecked());

  if (!desktop) await page.keyboard.press('Escape');
  if (desktop) {
    await showPostSettings();
    const path = '**/api/cms/entries/1';
    const pending = page.waitForRequest(request => request.method() === 'PATCH', { timeout: 8500 });
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    await page.route(path, async route => {
      await held;
      await route.fulfill({ json: { ...payload, id: 1, status: 'draft', updatedAt: createdAt, translations: [] } });
    }, { times: 1 });
    await title.fill('Автосохранение');
    await pending;
    try {
      assert.ok(await canvas.isDisabled());
      await title.fill('Ввод во время автосохранения');
    } finally { finish(); }
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click({ trial: true });
    assert.equal(await title.inputValue(), 'Ввод во время автосохранения');
  }
  await title.fill('Несохранённые изменения');
  await showPostSettings();
  await page.getByRole('button', { name: 'История правок' }).press('Enter');
  await page.getByRole('button', { name: 'Версия 1' }).press('Enter');
  await page.getByRole('heading', { name: 'Прежний заголовок' }).waitFor();
  const restore = posted(page, '/api/cms/entries/1/revisions/1/restore');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Восстановить' }).click();
  assert.deepEqual((await restore).postDataJSON(), { expectedUpdatedAt: createdAt });
  await page.getByRole('status').filter({ hasText: 'Версия восстановлена' }).waitFor();
  assert.equal(await title.inputValue(), 'Прежний заголовок');
  await body.getByText(formatted).waitFor({ state: 'hidden' });
  await showPostSettings();
  assert.equal(await category.isChecked(), false);
  await seoTab.press('Enter');
  assert.equal(await noindex.isChecked(), false);

  await postTab.press('Enter');
  await page.getByRole('button', { name: 'Создать перевод' }).press('Enter');
  const translatedSlug = page.getByRole('textbox', { name: 'Адрес перевода (EN)' });
  await translatedSlug.fill('announcement');
  const translation = posted(page, '/api/cms/entries/1/translations');
  await translatedSlug.press('Enter');
  assert.deepEqual((await translation).postDataJSON(), { locale: 'en', slug: 'announcement' });
  await page.waitForURL(/\/admin\/cms\/entries\/2$/);
  await page.locator('a[href="/admin/cms/entries?locale=en"]').waitFor({ state: 'attached' });
  await showPostSettings();
  await page.getByRole('checkbox', { name: 'News', exact: true }).waitFor();
  if (!desktop) await page.keyboard.press('Escape');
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

{
  const { page, close } = await fixture(false, 1440, 'author');
  try {
    await page.getByRole('checkbox', { name: 'Местные новости' }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Добавить категорию|Добавить тег/ }).count(), 0);
    await page.getByRole('searchbox', { name: 'Найти тег' }).fill('обнов');
    await page.getByRole('button', { name: 'Обновления', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Убрать тег Обновления' }).waitFor();
  } finally {
    await close();
  }
  console.log('CMS author term selection passed');
}

for (const [desktop, width] of [[false, 390], [true, 1440]] as const) {
  const { page, close } = await fixture(desktop, width);
  try {
    await checkPost(page, desktop);
    if (desktop) await checkTerms(page);
  } finally {
    await close();
  }
  console.log(`CMS editorial UI passed at ${width}px`);
}
