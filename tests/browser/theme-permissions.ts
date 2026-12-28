import assert from 'node:assert/strict';
import { openAdmin } from './admin-fixture.ts';

const active = {
  name: 'default', label: 'Default', version: '1.0.0', active: true, description: 'Базовая тема',
  accent: '#2F5BEA', error: null, installedAt: '2026-01-01T00:00:00Z',
};
const plain = { ...active, name: 'plain', label: 'Plain', active: false };
const fields = {
  accent: {
    type: 'color', label: 'Акцентный цвет', default: '#2F5BEA', contrastWith: [],
    presets: [{ label: 'Синий', value: '#2F5BEA' }, { label: 'Фиолетовый', value: '#7A4DE8' }],
  },
};

for (const width of [390, 1440]) {
  let mode = 'appearance';
  let values = { accent: active.accent };
  const { page, close } = await openAdmin({
    width, modules: [], path: '/admin/themes',
    respond(request, key) {
      if (key === 'GET /api/auth/session') {
        const permissions = mode === 'installation' ? ['themes.manage', 'themes.install'] : ['themes.manage'];
        return { json: { user: { id: 1, email: 'admin@example.test', role: 'admin', permissions }, csrfToken: 'test' } };
      }
      if (key === 'GET /api/themes') {
        if (mode === 'denied') return { status: 403, json: { error: { code: 'forbidden', message: 'Нет доступа.' } } };
        const pinned = mode === 'pinned';
        return { json: { pinned, themes: pinned ? [active] : [active, plain] } };
      }
      if (key === 'PUT /api/themes/default/settings') values = request.postDataJSON().values;
      if (key.endsWith(' /api/themes/default/settings')) return { json: { fields, values, resolved: values } };
    },
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const upload = button('Загрузить тему (.zip)');
  const archive = page.locator('input[accept=".zip"]');
  const remove = button('Удалить');
  const activate = button('Активировать');
  const save = button('Сохранить');
  try {
    await save.waitFor();
    assert.equal(await upload.count(), 0);
    assert.equal(await archive.count(), 0);
    assert.equal(await remove.count(), 0);
    assert.equal(await activate.count(), 1);
    await button('Синий').focus();
    await page.keyboard.press('Tab');
    assert.ok(await button('Фиолетовый').evaluate(el => el.matches(':focus-visible')));
    await page.keyboard.press('Enter');
    await save.press('Enter');
    await page.getByRole('status').filter({ hasText: 'Настройки сохранены.' }).waitFor();
    assert.equal(values.accent, '#7A4DE8');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    mode = 'installation';
    await page.reload();
    await save.waitFor();
    assert.equal(await upload.count(), 1);
    assert.equal(await archive.count(), 1);
    await remove.press('Enter');
    await button('Подтвердить удаление').waitFor();
    await button('Отмена').press('Enter');
    await remove.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    mode = 'pinned';
    let resume!: () => void;
    const pending = new Promise<void>(resolve => { resume = resolve; });
    await page.route('**/api/themes', async route => { await pending; await route.fallback(); }, { times: 1 });
    await page.reload();
    try {
      await page.getByRole('heading', { name: 'Темы', exact: true }).waitFor();
      await page.getByRole('status').filter({ hasText: 'Загрузка' }).waitFor();
      assert.equal(await upload.count(), 0);
    } finally { resume(); }
    await save.waitFor();
    assert.equal(await upload.count(), 0);
    assert.equal(await activate.count(), 0);
    assert.equal(await remove.count(), 0);
    assert.equal(await button('Фиолетовый').getAttribute('aria-pressed'), 'true');

    mode = 'denied';
    await page.reload();
    await page.getByRole('alert').filter({ hasText: 'Нет доступа.' }).waitFor();
    assert.equal(await page.getByRole('status').count(), 0);
    assert.equal(await upload.count(), 0);
    assert.equal(await save.count(), 0);
    console.log(`Theme permissions and keyboard passed at ${width}px`);
  } finally { await close(); }
}
