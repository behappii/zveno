import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openAdmin } from './admin-fixture.ts';

const session = {
  user: { id: 1, email: 'admin@example.test', role: 'admin', permissions: ['media.edit', 'media.delete'] },
  csrfToken: 'test-csrf',
};
const media = {
  id: 1, url: '/real-estate/images/sea.jpg', originalName: 'sea.jpg', mime: 'image/jpeg',
  size: 54000, width: 800, height: 600, variants: [], alt: { ru: 'было' }, uploadedBy: 1,
};
const stale = { status: 409, json: { error: { code: 'stale_generation', message: 'Запрос отклонён.' } } };

for (const width of [390, 1440]) {
  const first = randomUUID();
  const second = randomUUID();
  let generation = first;
  let details = 0;
  const logins: string[] = [];
  const deletes: string[] = [];
  const { page, close } = await openAdmin({
    width, modules: [], path: '/admin/media',
    respond(request, key) {
      const headers = { 'X-Zveno-Generation': generation };
      if (key === 'GET /api/auth/session') {
        return { headers, status: 401, json: { error: { code: 'unauthenticated', message: 'Войдите.' } } };
      }
      if (key === 'POST /api/auth/login') {
        const supplied = request.headers()['x-zveno-generation'];
        logins.push(supplied);
        return supplied === generation ? { headers, json: session } : { headers, ...stale };
      }
      if (key === 'GET /api/extensions/runtime') return { headers, json: { generation, locale: 'ru', modules: [] } };
      if (key === 'GET /api/media') return { headers, json: { locales: ['ru'], items: [media], total: 1, page: 1, perPage: 24 } };
      if (key === 'GET /api/media/1') {
        details++;
        if (details === 2) {
          return { headers, status: 503, json: { error: { code: 'unavailable', message: 'Сервис временно недоступен.' } } };
        }
        const usage = details > 1 ? [{ label: 'Обложка записи' }] : [];
        return { headers, json: { ...media, usage } };
      }
      if (key === 'DELETE /api/media/1') {
        const supplied = request.headers()['x-zveno-generation'];
        deletes.push(supplied);
        if (supplied !== generation) return { headers, ...stale };
        return { headers, status: 409, json: { error: { code: 'conflict', message: 'Файл используется.' } } };
      }
    },
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const reload = button('Перечитать данные');
  const login = async () => {
    await page.locator('input[type="email"]').fill(session.user.email);
    await page.locator('input[type="password"]').fill('test-password');
    await button('Войти').press('Enter');
  };
  try {
    await button('Войти').waitFor();
    generation = second;
    await login();
    await page.getByText('Запрос отклонён.', { exact: true }).waitFor();
    assert.deepEqual(logins, [first]);
    assert.ok(await reload.isVisible(), 'A stale login must offer a reload without a session');
    await Promise.all([page.waitForEvent('load'), reload.press('Enter')]);
    await login();
    await page.getByRole('button', { name: /sea\.jpg/ }).press('Enter');
    assert.deepEqual(logins, [first, second]);
    await page.getByText('Нигде не используется.').waitFor();
    const alt = page.getByRole('textbox', { name: 'Описание для незрячих (alt), RU' });
    await alt.fill('новый alt');
    generation = randomUUID();
    await button('Удалить').press('Enter');
    await button('Удалить без возврата').press('Enter');
    await page.getByText('Запрос отклонён.', { exact: true }).waitFor();
    await reload.waitFor();
    assert.equal(await alt.inputValue(), 'новый alt');
    assert.equal(details, 1, 'A stale delete must not reselect the file');
    assert.deepEqual(deletes, [second]);
    // После возврата прежнего состава обычный конфликт обновляет список ссылок.
    await button('Закрыть').press('Enter');
    generation = second;
    await button('Удалить').press('Enter');
    await button('Удалить без возврата').press('Enter');
    await page.getByText('Файл используется.', { exact: true }).waitFor();
    assert.equal(await alt.inputValue(), 'новый alt');
    assert.equal(details, 2);
    assert.ok(!await page.getByText('Нигде не используется.').isVisible(), 'A failed refresh must invalidate old usage');
    assert.ok(await button('Удалить').isDisabled());
    await page.getByText('Не удалось проверить, где используется файл.', { exact: true }).waitFor();
    await button('Проверить ещё раз').press('Enter');
    await page.getByText('Обложка записи').waitFor();
    assert.equal(await alt.inputValue(), 'новый alt');
    assert.equal(details, 3);
    assert.deepEqual(deletes, [second, second]);
    assert.ok(await button('Удалить').isDisabled());
    assert.ok(!await reload.isVisible());
    console.log(`Login and media generation conflicts passed at ${width}px`);
  } finally { await close(); }
}
