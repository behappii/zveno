import assert from 'node:assert/strict';
import type { Request } from 'playwright';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { collectBlocks, describeCatalog } from '../../packages/block-kit/src/catalog.ts';
import { openAdmin } from './admin-fixture.ts';

const createdAt = '2026-01-01T00:00:00.000Z';
const modules = [createCmsModule()];
const catalog = describeCatalog(collectBlocks(modules));
const item = (id: number) => ({
  id, url: '/real-estate/images/sea.jpg', originalName: `photo-${id}.jpg`,
  alt: { ru: `Описание ${id}` }, variants: [{ format: 'webp', width: 400, url: '/real-estate/images/sea.jpg' }],
});

async function checkPhotos(width: number, ids: number[], mode: 'ok' | 'missing' | 'error') {
  const requests: string[] = [];
  const blocks = ids.map((id, index) => ({
    type: 'image', version: 2, props: { image: { mediaId: id, ...(index === 0 && { alt: 'Собственный alt' }) }, caption: `Подпись ${index + 1}` },
  }));
  const entry = {
    id: 1, type: 'post', locale: 'ru', slug: 'photos', status: 'draft', title: 'Запись с фотографиями',
    updatedAt: createdAt, translations: [], seo: { noindex: false }, data: {}, authorId: 1,
    publicPath: '/blog/photos', publishedRevisionId: null, hasUnpublishedChanges: false, blocks,
  };
  const { page, close } = await openAdmin({
    modules, width, path: '/admin/cms/entries/1',
    respond(request: Request, key: string) {
      if (key.startsWith('GET /api/media/')) requests.push(new URL(request.url()).pathname + new URL(request.url()).search);
      if (key === 'GET /api/auth/session') return { json: { user: { id: 1, email: 'editor@example.test', role: 'editor', permissions: ['entries.edit'] }, csrfToken: 'test' } };
      if (key === 'GET /api/cms/types') return { json: { locales: ['ru'], defaultLocale: 'ru', types: [{ name: 'post', label: 'Запись', fields: [] }], taxonomies: [] } };
      if (key === 'GET /api/cms/canvas') return { json: { blocks: catalog } };
      if (key === 'GET /api/cms/entries/1') return { json: entry };
      if (key === 'GET /api/cms/terms') return { json: { items: [] } };
      if (key === 'GET /api/media/previews') {
        if (mode === 'error') return { status: 500, json: { error: { code: 'fixture', message: 'Ошибка' } } };
        const requested = (new URL(request.url()).searchParams.get('ids') ?? '').split(',').map(Number);
        return { json: { items: requested.filter(id => mode !== 'missing' || id !== ids.at(-1)).map(item) } };
      }
      const individual = /^GET \/api\/media\/(\d+)$/.exec(key);
      if (individual) return { json: { ...item(Number(individual[1])), width: 800, height: 600, mime: 'image/jpeg', size: 54000, uploadedBy: 1, createdAt } };
    },
  });
  try {
    const photos = page.getByRole('button', { name: 'Изменить изображение' });
    await photos.last().waitFor();
    assert.equal(await photos.count(), ids.length);
    for (const [index, id] of ids.entries()) {
      const photo = photos.nth(index);
      if (mode === 'error' || (mode === 'missing' && index === ids.length - 1)) {
        await photo.getByText(index === 0 ? 'Собственный alt' : 'Изображение недоступно').waitFor();
      } else {
        const alt = index === 0 ? 'Собственный alt' : `Описание ${id}`;
        await photo.locator(`img[alt="${alt}"]`).waitFor();
      }
    }
    const initialRequests = [...requests];
    if (mode === 'ok') {
      await photos.first().press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Изображение в записи' });
      const alt = dialog.getByRole('textbox', { name: 'Описание для незрячих (alt)' });
      assert.equal(await alt.inputValue(), 'Собственный alt');
      await alt.fill('Новый alt');
      await dialog.getByRole('button', { name: 'Применить' }).press('Enter');
      await photos.first().locator('img[alt="Новый alt"]').waitFor();
      if (process.env.PHOTO_SCREENSHOT_DIR) {
        const name = `cms-photo-${width}-${ids.length}-${new Set(ids).size}.png`;
        await page.screenshot({ path: `${process.env.PHOTO_SCREENSHOT_DIR}/${name}` });
      }
    }
    const batch = initialRequests.filter(path => path.startsWith('/api/media/previews?'));
    const individual = requests.filter(path => /^\/api\/media\/\d+$/.test(path));
    assert.deepEqual(individual, [], 'Редактор не должен запрашивать каждую фотографию отдельно');
    assert.equal(batch.length, 1, `Ожидался один пакетный запрос: ${requests.join(', ')}`);
    const requestedIds = new URL(batch[0], 'http://fixture').searchParams.get('ids')!.split(',').map(Number);
    assert.deepEqual(requestedIds, [...new Set(ids)], 'Пакет должен содержать уникальные ID по порядку');
  } finally {
    await close();
  }
}

const failures: unknown[] = [];
for (const width of [390, 1440]) {
  for (const [ids, mode] of [
    [[1], 'ok'],
    [Array.from({ length: 20 }, (_, i) => i + 1), 'ok'],
    [[...Array.from({ length: 19 }, (_, i) => i + 1), 1], 'ok'],
    [[1, 2], 'missing'],
    [[1, 2], 'error'],
  ] as const) {
    try {
      await checkPhotos(width, [...ids], mode);
      console.log(`CMS photo previews passed: ${width}px, ${ids.length} photos, ${mode}`);
    } catch (error) {
      console.error(`CMS photo previews failed: ${width}px, ${ids.length} photos, ${mode}`, error);
      failures.push(error);
    }
  }
}
assert.equal(failures.length, 0, `${failures.length} photo preview scenarios failed`);
