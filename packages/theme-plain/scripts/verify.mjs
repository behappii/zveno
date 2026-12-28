// Run after `bun run theme:build packages/theme-plain` from the repository root.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import manifest from '../theme.json' with { type: 'json' };

const directory = new URL(`../../../dist/themes/plain/${manifest.version}/`, import.meta.url);
const { render } = await import(new URL('server/index.js', directory).href);

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
  const page = await browser.newPage();
  const result = render('cms/page', {
    entry: {
      id: 1, type: 'page', locale: 'ru', translationGroup: 'g', slug: 'home',
      status: 'published', title: 'Простая тема', data: {},
      blocks: [
        { type: 'hero', version: 1, props: { title: 'Сайт начинается с содержания', text: 'Одна колонка, понятная навигация и ничего лишнего.', primaryLabel: 'Читать журнал', primaryHref: '/blog' } },
        { type: 'rich-text', version: 2, props: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Текст страницы в учебной теме Plain.' }] }] } } },
        { type: 'cta', version: 1, props: {} },
      ],
    },
    site: { name: 'Пример сайта', locales: ['ru', 'en'], defaultLocale: 'ru' },
    settings: {}, locale: 'ru', assetBase: '/assets',
    translations: [{ locale: 'en', label: 'EN', href: '/en/' }],
    blockVersions: { hero: 1, 'rich-text': 2 },
  });
  await page.route('http://plain.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/assets/')) {
      const file = path.slice(8);
      assert.match(file, /^(?:tokens\.css|plain\.css|plain-logo\.png)$/);
      await route.fulfill({
        body: await readFile(new URL(`assets/${file}`, directory)),
        contentType: file.endsWith('.css') ? 'text/css' : 'image/png',
      });
    } else {
      await route.fulfill({
        body: `<!doctype html><html lang="ru"><head>${result.head}</head><body>${result.body}</body></html>`,
        contentType: 'text/html',
      });
    }
  });
  await page.goto('http://plain.test/');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      font: getComputedStyle(document.querySelector('.plain-site')).fontFamily,
      logo: document.querySelector('img').naturalWidth,
    }));
    assert.equal(metrics.overflow, false);
    assert.equal(metrics.logo, 48);
    assert.match(metrics.font, /system-ui/);
    const screenshot = join(tmpdir(), `zveno-plain-${width}.png`);
    await page.screenshot({ path: screenshot, fullPage: true });
    console.log(`${width}px: no overflow, system font, logo loaded; ${screenshot}`);
  }
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').textContent(), 'К содержимому');
  console.log('Keyboard: skip link receives first focus.');
} finally {
  await browser.close();
}
