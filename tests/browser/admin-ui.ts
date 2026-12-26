import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { openEditor } from './admin-fixture.ts';

async function checkContext(page: Page, mode: 'page' | 'cms') {
  const iframe = page.locator('iframe[title="Предпросмотр страницы"]');
  const canvas = iframe.contentFrame();
  const menu = page.getByRole('menu');
  const block = mode === 'cms' ? canvas.getByRole('button').first()
    : canvas.getByRole('button', { name: 'Заголовок', exact: true }).first();
  const trigger = page.getByRole('button', { name: 'Предпросмотр', exact: true });
  for (const width of ['390 px', '768 px', '1280 px', 'По ширине']) {
    await trigger.click();
    await page.getByRole('button', { name: width, exact: true }).click();
    const frameBox = await iframe.boundingBox();
    assert.ok(frameBox);
    const point = await block.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return { x: (rect.right - 10) / innerWidth, y: (rect.top + 10) / innerHeight };
    });
    const x = frameBox.x + point.x * frameBox.width;
    const y = frameBox.y + point.y * frameBox.height;
    await page.mouse.click(x, y, { button: 'right' });
    await menu.waitFor();
    assert.equal(await block.getAttribute('aria-pressed'), 'true');
    const box = await menu.boundingBox();
    const screen = page.viewportSize()!;
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= screen.width + 1
      && box.y + box.height <= screen.height + 1, 'Commands must fit in the viewport');
    assert.ok(x >= box.x - 16 && x <= box.x + box.width + 16 && y >= box.y - 16 && y <= box.y + box.height + 16,
      'The menu should be anchored near the pointer, including in scaled iframes');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await canvas.locator('[data-builder-selected]:focus').waitFor();
    assert.ok(await block.evaluate(node => node.matches(':focus')));
  }
  if (mode === 'page') {
    // The second paragraph extends past the bottom edge of the frame.
    const box = await iframe.boundingBox();
    assert.ok(box);
    await page.mouse.click(box.x + box.width - 18, box.y + box.height - 18, { button: 'right' });
    await menu.waitFor();
    const commands = await menu.boundingBox();
    assert.ok(commands && commands.y >= 0 && commands.y + commands.height <= page.viewportSize()!.height + 1);
    await canvas.locator('body').evaluate(() => window.scrollBy(0, 100));
    await menu.waitFor({ state: 'hidden' });
    await block.click();
  }
  await block.press('Shift+F10');
  await menu.waitFor();
  if (mode === 'cms') {
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await canvas.locator('[data-builder-selected]:focus').waitFor();
    return;
  }
  await menu.getByRole('menuitem', { name: 'Дублировать', exact: true }).click();
  await menu.waitFor({ state: 'hidden' });
  const copy = canvas.getByText('Первый блок', { exact: true }).nth(1);
  await copy.waitFor();
  const undo = page.getByRole('button', { name: 'Отменить', exact: true });
  await undo.click();
  await copy.waitFor({ state: 'detached' });
  assert.ok(await undo.isDisabled());

  await block.press('Enter');
  const field = canvas.getByRole('textbox');
  const nativeMenu = await field.evaluate(node =>
    node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  assert.ok(nativeMenu, 'Inline editing must keep the system context menu');
  assert.equal(await menu.count(), 0);
  await field.press('Escape');
  await block.press('Shift+F10');
  await menu.waitFor();
  const paragraph = canvas.getByRole('button', { name: 'Текст', exact: true });
  await paragraph.click({ position: { x: 10, y: 260 } });
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await paragraph.getAttribute('aria-pressed'), 'true');

  for (const [width, height] of [[320, 740], [740, 320]]) {
    await page.setViewportSize({ width, height });
    // Let the editor apply the orientation change before dispatching the pointer event.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    await page.mouse.click(width / 2, height / 2, { button: 'right' });
    await menu.waitFor();
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      'A centered menu must fit on a narrow screen');
    assert.ok(await menu.evaluate(el => el.scrollHeight <= el.clientHeight), 'All four commands must be visible');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
  }
}

async function checkCommands(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const canvas = page.frameLocator('iframe');
  const properties = button('Свойства');
  await properties.hover();
  const tip = page.getByRole('tooltip');
  await tip.waitFor();
  assert.equal((await tip.textContent())?.trim(), 'Свойства');
  await page.mouse.move(0, 0);
  await tip.waitFor({ state: 'hidden' });
  await button('Предпросмотр').focus();
  await page.keyboard.press('Shift+Tab');
  await tip.waitFor();
  assert.ok(await properties.evaluate(el => el === document.activeElement));
  await button('Блоки').hover();
  await tip.filter({ hasText: 'Блоки' }).waitFor();
  assert.equal(await tip.count(), 1, 'Moving the pointer must replace the keyboard tooltip');
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });

  await canvas.getByText('Первый блок').click();
  const actions = button('Действия блока');
  await actions.press('Enter');
  const menu = page.getByRole('menu');
  await menu.waitFor();
  const duplicate = menu.getByRole('menuitem', { name: 'Дублировать', exact: true });
  for (let i = 0; i < 4 && !(await duplicate.evaluate(el => el === document.activeElement)); i++) {
    await page.keyboard.press('ArrowDown');
  }
  assert.ok(await duplicate.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'hidden' });
  await canvas.getByText('Первый блок', { exact: true }).nth(1).waitFor();
  await button('Отменить').click();
  await canvas.getByText('Первый блок', { exact: true }).nth(1).waitFor({ state: 'detached' });
  assert.equal(await canvas.getByText('Первый блок', { exact: true }).count(), 1);
  assert.ok(await button('Отменить').isDisabled());
  assert.ok(await button('Повторить').isEnabled());
}

async function checkContextAutosave(page: Page) {
  const canvas = page.frameLocator('iframe[title="Предпросмотр страницы"]');
  const heading = canvas.getByRole('button', { name: 'Заголовок', exact: true }).first();
  const menu = page.getByRole('menu');
  await heading.press('Enter');
  const field = canvas.getByRole('textbox');
  await field.fill('Заголовок после автосохранения');
  const autosave = page.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === '/api/builder/documents/1/draft');
  await field.press('Enter');
  await heading.getByText('Заголовок после автосохранения', { exact: true }).waitFor();
  await heading.press('Shift+F10');
  await menu.waitFor();
  assert.ok((await autosave).ok());
  await page.getByRole('status').filter({ hasText: 'Изменения сохранены' }).waitFor();
  assert.ok(await menu.isVisible(), 'Acknowledging the same document must keep the menu open');
  assert.equal(await menu.locator('[role="menuitem"]:focus').count(), 1);
  await page.keyboard.press('Escape');
  await heading.and(canvas.locator(':focus')).waitFor();
}

async function checkContextFocus(page: Page) {
  const canvas = page.frameLocator('iframe[title="Предпросмотр страницы"]');
  const headings = canvas.getByRole('button', { name: 'Заголовок', exact: true });
  const menu = page.getByRole('menu');
  const duplicate = menu.getByRole('menuitem', { name: 'Дублировать', exact: true });
  await page.locator('#builder-tools').waitFor({ state: 'hidden' });
  await page.locator('#builder-inspector').waitFor({ state: 'hidden' });

  async function duplicateWithKeyboard() {
    await headings.first().press('Shift+F10');
    await menu.waitFor();
    await page.keyboard.press('ArrowDown');
    assert.ok(await duplicate.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
    await menu.waitFor({ state: 'hidden' });
  }

  await duplicateWithKeyboard();
  await headings.nth(1).waitFor();
  assert.ok(await headings.nth(1).evaluate(el => el.matches(':focus')), 'The duplicate must receive focus after redraw');

  let releasePreview!: () => void;
  const pendingPreview = new Promise<void>(resolve => { releasePreview = resolve; });
  await page.route('**/api/builder/documents/1/preview', async route => {
    await pendingPreview;
    await route.fallback();
  }, { times: 1 });
  try {
    await duplicateWithKeyboard();
    const toolbar = page.getByRole('button', { name: 'Предпросмотр', exact: true });
    await toolbar.focus();
    releasePreview();
    await headings.nth(2).waitFor();
    assert.ok(await toolbar.evaluate(el => el === document.activeElement), 'Redrawing must respect the new focus');
  } finally {
    releasePreview();
  }
}

async function checkContextMove(page: Page) {
  const canvas = page.frameLocator('iframe[title="Предпросмотр страницы"]');
  const heading = canvas.getByRole('button', { name: 'Заголовок', exact: true }).last();
  const menu = page.getByRole('menu', { name: 'Действия блока' });
  const moveDown = menu.getByRole('menuitem', { name: 'Переместить блок ниже', exact: true });

  await heading.press('Shift+F10');
  await menu.waitFor();
  if (!(await moveDown.evaluate(el => el === document.activeElement))) await page.keyboard.press('ArrowDown');
  assert.ok(await moveDown.evaluate(el => el === document.activeElement));
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'hidden' });

  // The heading is now after the long paragraph.
  const moved = heading.and(canvas.locator('section:last-child'));
  await moved.waitFor();
  assert.ok(await moved.evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return el.matches(':focus') && bounds.bottom > 0 && bounds.top < window.innerHeight;
  }), 'The moved heading must remain focused and intersect the canvas viewport');
}

async function checkCmsPageScreen(page: Page) {
  const back = page.getByRole('link', { name: /Страницы/ });
  await back.waitFor();
  assert.equal(await back.getAttribute('href'), '/admin/cms/pages');
  assert.equal(await page.getByRole('navigation', { name: 'Разделы админки' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Визуальный редактор|Обычный редактор/ }).count(), 0);
  await page.getByRole('textbox', { name: 'Заголовок страницы' }).waitFor();
  await page.getByRole('textbox', { name: 'Адрес', exact: true }).waitFor();
}

async function checkNewCmsPage(page: Page) {
  await checkCmsPageScreen(page);
  const creations: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/cms/entries') {
      creations.push(request.postDataJSON());
    }
  });
  await page.getByRole('textbox', { name: 'Заголовок страницы' }).fill('Новая страница');
  await page.getByRole('region', { name: 'Холст' }).getByRole('button', { name: 'Добавить блок' }).press('Enter');
  const preview = page.waitForRequest((request) => request.method() === 'POST'
    && new URL(request.url()).pathname === '/api/cms/preview/page');
  await page.getByRole('button', { name: 'Первый экран', exact: true }).press('Enter');
  const draft = (await preview).postDataJSON();
  assert.equal(draft.title, 'Новая страница');
  assert.equal(draft.document.roots.length, 1);
  assert.equal(draft.document.roots[0].type, 'cms/hero');
  const canvas = page.frameLocator('iframe[title="Предпросмотр страницы"]');
  await canvas.getByRole('button', { name: 'Первый экран', exact: true }).waitFor();
  assert.deepEqual(creations, [], 'Opening the editor and previewing a draft must not create an entry');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.waitForURL(/\/admin\/cms\/pages\/1$/);
  await checkCmsPageScreen(page);
  await canvas.getByRole('button', { name: 'Первый экран', exact: true }).waitFor();
  assert.equal(creations.length, 1);
  assert.partialDeepStrictEqual(creations[0], {
    title: 'Новая страница', slug: 'novaya-stranitsa', type: 'page', blocks: [{ type: 'hero', version: 1 }],
  });
  await page.getByRole('link', { name: /Страницы/ }).click();
  await page.waitForURL(/\/admin\/cms\/pages$/);
  await page.getByRole('link', { name: 'Новая страница', exact: true }).waitFor();
}

const widths = [320, 390, 1280, 1440] as const;
const scenarios = [
  { mode: 'page', viewports: widths },
  { mode: 'template', viewports: [1280] },
  { mode: 'cms', viewports: [390, 1440] },
] as const;

for (const { mode, viewports } of scenarios) {
  const { page, close } = await openEditor(mode, viewports[0]);
  try {
    const trigger = page.getByRole('button', { name: 'Предпросмотр', exact: true });
    const firstOption = page.getByRole('button', { name: 'По ширине', exact: true });
    const nextOption = page.getByRole('button', { name: '390 px', exact: true });

    let sampleRequests = 0;
    if (mode === 'template') {
      await page.frameLocator('iframe').getByText(/Квартира у моря/).waitFor();
      page.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/samples')) sampleRequests++;
      });
    }
    for (const width of viewports) {
      await page.setViewportSize({ width, height: 900 });
      await trigger.press('Enter');
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');

      await page.keyboard.press('Tab');
      assert.ok(await firstOption.evaluate(element => element === document.activeElement));
      await page.keyboard.press('Tab');
      assert.ok(await nextOption.evaluate(element => element === document.activeElement));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${mode} at ${width}px has horizontal page overflow with preview options open`);

      const panelId = await trigger.getAttribute('aria-controls');
      assert.ok(panelId);
      const panel = page.locator(`[id="${panelId}"]`);
      const rect = await panel.boundingBox();
      assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width && rect.y >= 0 && rect.y + rect.height <= 900);
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.keyboard.press('Escape');
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      assert.ok(await trigger.evaluate(element => element === document.activeElement));

      console.log(`Preview controls passed for ${mode} at ${width}px`);
    }

    const canvas = page.frameLocator('iframe[title="Предпросмотр страницы"]');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    if (mode === 'template') {
      await trigger.click();
      const sample = page.getByLabel('Объект для предпросмотра');
      assert.equal(await sample.inputValue(), 'sea');
      await sample.selectOption('park');
      await canvas.getByText(/Студия у парка/).waitFor();
      await page.locator('a[href="/properties/park"]').waitFor();
      await trigger.click();
      await trigger.click();
      assert.equal(await sample.inputValue(), 'park');
      assert.equal(sampleRequests, 0, 'Reopening preview must reuse the loaded sample list');

      const reload = button('Обновить список');
      await page.route('**/samples?*', route => route.fulfill({ json: { samples: [] } }), { times: 1 });
      await reload.click();
      await page.getByText('Нет опубликованных объектов для предпросмотра.').waitFor();
      await page.route('**/samples?*', route => route.fulfill({
        status: 503, json: { error: { code: 'unavailable', message: 'Список временно недоступен' } },
      }), { times: 1 });
      await reload.click();
      await page.getByText('Список временно недоступен').waitFor();
      await reload.click();
      await canvas.getByText(/Квартира у моря/).waitFor();
    } else if (mode === 'cms') {
      await checkCmsPageScreen(page);
      await page.getByRole('button', { name: 'Опубликовать', exact: true }).waitFor();
      await page.setViewportSize({ width: 390, height: 900 });
      await checkContext(page, mode);
      await canvas.getByRole('button').first().click();
      const properties = button('Свойства');
      await properties.tap();
      assert.equal(await properties.getAttribute('aria-expanded'), 'true');
      const actions = button('Действия блока');
      const menu = page.getByRole('menu');
      for (const [width, height] of [[320, 740], [720, 320], [390, 900]]) {
        await page.setViewportSize({ width, height });
        await actions.tap();
        await menu.waitFor();
        const bounds = await menu.boundingBox();
        const inspector = await page.locator('#builder-inspector').boundingBox();
        assert.ok(bounds && inspector && bounds.x >= inspector.x && bounds.x + bounds.width <= width
          && bounds.y >= inspector.y && bounds.y + bounds.height <= height + 1,
          `Menu clipped in the CMS inspector at ${width}×${height}`);
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        assert.equal(await properties.getAttribute('aria-expanded'), 'true');
      }
      await button('Заменить').click();
      const picker = page.getByRole('dialog', { name: 'Выбрать картинку' });
      await picker.waitFor();
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await properties.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await properties.getAttribute('aria-expanded'), 'false');

      await page.setViewportSize({ width: 1280, height: 900 });
      const field = await button('Заменить').elementHandle();
      await actions.press('Enter');
      await menu.waitFor();
      await page.setViewportSize({ width: 320, height: 740 });
      await page.locator('#builder-inspector').waitFor({ state: 'hidden' });
      await page.locator('[role="menu"]').waitFor({ state: 'detached' });
      assert.ok(await field.evaluate(el => el.isConnected), 'Hiding the inspector must keep its fields mounted');
      await page.keyboard.press('Escape');
      await checkCmsPageScreen(page);

      await page.setViewportSize({ width: 390, height: 900 });
      await canvas.getByRole('button').first().click();
      await properties.tap();
      const originalActions = await actions.getAttribute('id');
      await actions.press('Enter');
      await menu.waitFor();
      const duplicate = menu.getByRole('menuitem', { name: 'Дублировать', exact: true });
      assert.ok(await duplicate.evaluate(el => el === document.activeElement));
      await page.keyboard.press('Enter');
      await menu.waitFor({ state: 'hidden' });
      assert.notEqual(await actions.getAttribute('id'), originalActions);
      assert.ok(await actions.evaluate(el => el === document.activeElement), 'Duplicating must focus the new block actions');
      await page.keyboard.press('Escape');
      assert.equal(await properties.getAttribute('aria-expanded'), 'false');
      await checkCmsPageScreen(page);

      await properties.tap();
      for (const remaining of [1, 0]) {
        await actions.press('Enter');
        await menu.waitFor();
        await page.keyboard.press('End');
        const remove = menu.getByRole('menuitem', { name: 'Удалить', exact: true });
        assert.ok(await remove.evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        await menu.waitFor({ state: 'hidden' });
        const target = remaining ? actions : page.getByRole('heading', { name: 'Свойства блока', exact: true });
        assert.ok(await target.evaluate(el => el === document.activeElement), 'Removing must keep focus in the inspector');
      }
      await page.keyboard.press('Escape');
      assert.equal(await properties.getAttribute('aria-expanded'), 'false');
      await page.keyboard.press('Escape');
      await checkCmsPageScreen(page);
    } else {
      for (const width of ['390', '768', '1280', 'auto']) {
        await trigger.click();
        await button(width === 'auto' ? 'По ширине' : width + ' px').click();
        await page.locator(`iframe[data-width="${width}"]`).waitFor();
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      }
      await trigger.click();
      const block = canvas.getByText('Первый блок');
      await block.click();
      await canvas.locator('[data-builder-selected]').filter({ hasText: 'Первый блок' }).waitFor();
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      await checkCommands(page);
      await checkContext(page, mode);
    }
  } finally {
    await close();
  }
}

{
  const { page, close } = await openEditor('cms-new', 390);
  try {
    await checkNewCmsPage(page);
  } finally {
    await close();
  }
}

{
  const { page, close } = await openEditor('page', 390);
  try {
    await checkContextAutosave(page);
    await checkContextFocus(page);
    await checkContextMove(page);
  } finally {
    await close();
  }
}
