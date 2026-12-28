import assert from 'node:assert/strict';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { openAdmin } from './admin-fixture.ts';

const locales = ['ru', 'en'];
const permissions = ['site.manage', 'themes.manage', 'entries.edit', 'terms.manage', 'forms.read', 'redirects.manage'];
const themes = Array.from({ length: 10 }, (_, i) => ({
  name: 'theme-' + i, label: 'Тема ' + i, version: '1.0.0', active: false, description: 'Тема для сайта',
  accent: '#2F5BEA', error: null, installedAt: '2026-01-01T00:00:00Z',
}));

for (const cms of [true, false]) {
  let admin = true;
  const writes: unknown[] = [];
  const values = { 'site.name': 'Сайт', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '' };
  const menus = { header: [], footer: [] };
  const { page, close } = await openAdmin({
    width: 1440, modules: cms ? [createCmsModule()] : [], path: '/admin/media',
    respond(request, key) {
      switch (key) {
        case 'GET /api/auth/session': return { json: {
          user: { id: 1, email: 'admin@example.test', role: admin ? 'admin' : 'editor', permissions: admin ? permissions : [] },
          csrfToken: 'test',
        } };
        case 'GET /api/media': return { json: { locales, items: [], total: 0, page: 1, perPage: 24 } };
        case 'GET /api/themes': return { json: { pinned: false, themes } };
        case 'GET /api/settings/site': return { json: { locale: 'ru', locales, values } };
        case 'GET /api/settings/site/en': return { json: { locale: 'en', locales, values: { ...values, 'site.name': 'Website' } } };
        case 'GET /api/cms/types': return { json: { locales, defaultLocale: 'ru', types: [], taxonomies: [] } };
        case 'GET /api/cms/site/ru': return { json: { values, menus } };
        case 'GET /api/cms/entries': return { json: { items: [], page: 1, perPage: 20, total: 0 } };
        case 'PUT /api/settings/site/en':
        case 'PUT /api/cms/menus/ru':
          writes.push(request.postDataJSON());
          return { json: request.postDataJSON() };
        case 'POST /api/auth/logout': return { status: 204 };
      }
    },
  });
  const nav = page.getByRole('navigation', { name: 'Разделы админки' });
  const link = (name: string) => nav.getByRole('link', { name, exact: true });
  const exit = link('Выйти');
  const settings = link('Настройки сайта');
  const save = page.getByRole('button', { name: 'Сохранить', exact: true });
  const title = page.getByLabel('Название сайта', { exact: true });
  const footer = async () => {
    const role = await nav.getByText('Администратор', { exact: true }).boundingBox();
    const logout = await exit.boundingBox();
    assert.ok(role && logout);
    for (const box of [role, logout]) {
      assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize()!.height, JSON.stringify(box));
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    return { role, logout };
  };
  try {
    await exit.waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });
    const origin = new URL(page.url()).origin;
    for (const [width, height] of [[1440, 900], [1024, 540], [320, 640], [390, 740]]) {
      await page.setViewportSize({ width, height });
      const before = await footer();
      await link('Темы').press('Enter');
      await page.getByRole('heading', { name: 'Тема 9' }).waitFor();
      assert.deepEqual(await footer(), before);
      if (width > 800) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        assert.ok(await page.evaluate(() => window.scrollY > 0));
        assert.deepEqual(await footer(), before);
      }
      await nav.locator('.zv-sidebar__item').last().focus();
      await page.keyboard.press('Tab');
      assert.ok(await exit.evaluate(node => node.matches(':focus-visible')));
      await link('Медиа').press('Enter');
      await page.getByRole('heading', { name: 'Медиа', exact: true }).waitFor();
      assert.deepEqual(await footer(), before);
    }
    assert.equal(await settings.count(), 1);
    assert.equal(await nav.locator('.zv-sidebar__group').filter({ hasText: 'Настройки сайта' })
      .locator('.zv-sidebar__label').textContent(), 'Сайт');
    await settings.press('Enter');
    await title.waitFor();
    assert.equal(await settings.getAttribute('aria-current'), 'page');
    assert.equal(await title.inputValue(), 'Сайт');
    await page.getByLabel('Язык', { exact: true }).selectOption('en');
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('main input')?.value === 'Website');
    await title.fill('New title');
    page.once('dialog', dialog => dialog.dismiss());
    await link('Медиа').click();
    assert.equal(await title.inputValue(), 'New title');
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Настройки сохранены' }).waitFor();
    assert.deepEqual(writes, [{ values: { ...values, 'site.name': 'New title' } }]);
    await settings.click();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('main input')?.value === 'Сайт');
    await page.goBack();
    await page.waitForFunction(() => document.querySelector<HTMLInputElement>('main input')?.value === 'Website');
    assert.equal(await page.getByLabel('Язык', { exact: true }).inputValue(), 'en');
    await page.goto(origin + '/admin/cms/site?locale=en');
    await title.waitFor();
    assert.match(page.url(), /\/admin\/settings\?locale=en$/);
    assert.equal(await title.inputValue(), 'Website');
    if (cms) {
      await link('Меню').click();
      await page.getByRole('button', { name: 'Добавить пункт' }).waitFor();
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/api/cms/menus/ru')),
        save.click(),
      ]);
      assert.deepEqual(writes[1], { menus });
    }
    await exit.press('Enter');
    await page.locator('input[type="password"]').waitFor();
    admin = false;
    await page.goto(origin + '/admin/settings');
    await page.getByText('Нет доступа', { exact: true }).waitFor();
    assert.equal(await settings.count(), 0);
    console.log('Admin navigation passed ' + (cms ? 'with CMS' : 'without modules'));
  } finally { await close(); }
}
