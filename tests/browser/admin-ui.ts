import assert from 'node:assert/strict';
import { openEditor } from './admin-fixture.ts';

const widths = [320, 390, 1280, 1440] as const;
const scenarios = [
  { mode: 'page', viewports: widths },
  { mode: 'template', viewports: [1280] },
  { mode: 'cms', viewports: [390] },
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
      await canvas.getByRole('button').first().click();
      const properties = button('Свойства');
      await properties.click();
      await button('Заменить').click();
      const picker = page.getByRole('dialog', { name: 'Выбрать картинку' });
      await picker.waitFor();
      await page.keyboard.press('Escape');
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await properties.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await properties.getAttribute('aria-expanded'), 'false');
      await page.keyboard.press('Escape');
      await button('Визуальный редактор').waitFor();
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
    }
  } finally {
    await close();
  }
}
