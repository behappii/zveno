import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
import { registerCmsFallbackAssets } from '../../modules/cms/src/public/fallback.ts';
import { loadTheme, themeFilePath } from '../../packages/kernel/src/theme-loader.ts';
import { mimeTypes } from '../../packages/kernel/src/static.ts';
import { formsHttp } from '../helpers/cms-forms-http.ts';
import defaultManifest from '../../packages/theme-default/theme.json' with { type: 'json' };
import plainManifest from '../../packages/theme-plain/theme.json' with { type: 'json' };

// Run after `bun run theme:check --build`. Set CONTACT_SCREENSHOTS to save PNGs.
for (const { name, version } of [defaultManifest, plainManifest]) {
  const theme = await loadTheme(name, version, 'dist/themes');
  const fixture = await formsHttp({ theme });
  registerCmsFallbackAssets(fixture.app);
  fixture.app.get(`${theme.assetBase}/*`, async (request, reply) => {
    const path = themeFilePath(theme, (request.params as { '*': string })['*']);
    if (!path) return reply.code(404).send();
    try { return reply.type(mimeTypes[extname(path)] ?? 'application/octet-stream').send(await readFile(path)); }
    catch { return reply.code(404).send(); }
  });
  const origin = await fixture.app.listen({ host: '127.0.0.1', port: 0 });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const locale of ['ru', 'en']) for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, javaScriptEnabled: false });
      const failures: string[] = [];
      page.on('response', response => { if (!response.ok()) failures.push(`${response.status()} ${response.url()}`); });
      await page.route('**/*', route => {
        if (new URL(route.request().url()).origin !== origin) {
          failures.push(`External request: ${route.request().url()}`);
          return route.abort();
        }
        return route.continue();
      });
      try {
        const path = locale === 'ru' ? '/contact' : '/en/contact';
        const response = await page.goto(origin + path, { waitUntil: 'networkidle' });
        assert.ok(response?.ok());
        assert.equal(await page.locator('script').count(), 0);
        await page.locator('form input[name="name"]').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(failures, []);
        if (process.env.CONTACT_SCREENSHOTS) {
          await mkdir(process.env.CONTACT_SCREENSHOTS, { recursive: true });
          await page.screenshot({ path: join(process.env.CONTACT_SCREENSHOTS, `${name}-${locale}-${width}.png`), fullPage: true });
        }
        const field = page.locator('#contact-name');
        await field.focus();
        await page.keyboard.press('Tab');
        assert.ok(await page.locator('#contact-email').evaluate(el => el.matches(':focus-visible')));
        await page.keyboard.type('visitor@example.test');
        await page.keyboard.press('Tab');
        assert.ok(await page.locator('#contact-message').evaluate(el => el.matches(':focus-visible')));
        await page.keyboard.type('A message');
        assert.equal(await page.locator('#contact-message').inputValue(), 'A message');
        await page.goto(origin + path + '?sent=1', { waitUntil: 'networkidle' });
        await page.getByRole('status').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(failures, []);
        console.log(`${name} ${locale} ${width}px: SSR, assets, focus and success passed`);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); await fixture.app.close(); }
}
