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

      await page.keyboard.press('Escape');
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      assert.ok(await trigger.evaluate(element => element === document.activeElement));

      console.log(`Preview controls passed for ${mode} at ${width}px`);
    }
  } finally {
    await close();
  }
}
