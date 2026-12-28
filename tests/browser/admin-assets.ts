// Run after admin:build. Each case opens a clean browser context with the
// existing API fixtures. No production cookies, files or database are needed.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { createCmsModule } from '../../modules/cms/src/index.ts';
import { openAdmin, openEditor } from './admin-fixture.ts';

const directory = 'dist/admin/assets/';
const files = (await readdir(directory)).filter(name => /\.(js|css)$/.test(name));
const totals = { files: files.length, bytes: 0, gzipBytes: 0 };
for (const name of files) {
  const file = await readFile(directory + name);
  totals.bytes += file.byteLength;
  totals.gzipBytes += gzipSync(file).byteLength;
}
assert.ok(totals.bytes > 0);
console.log(JSON.stringify({ cmsAdmin: totals }));

for (const mode of ['login', 'cms-new', 'cms', 'page'] as const) {
  const { page, close } = mode === 'login' ? await openAdmin({
    modules: [createCmsModule()], path: '/admin', width: 1440,
    respond: (_, key) => key === 'GET /api/auth/session' ? { status: 401, json: { error: { code: 'unauthenticated' } } } : undefined,
  }) : await openEditor(mode, 1440);
  try {
    if (mode === 'login') await page.locator('input[type="password"]').waitFor();
    await page.waitForLoadState('networkidle');
    const assets = await page.evaluate(() => performance.getEntriesByType('resource')
      .map(entry => entry as PerformanceResourceTiming)
      .filter(entry => new URL(entry.name).pathname.startsWith('/admin/assets/'))
      .map(entry => ({ file: new URL(entry.name).pathname.split('/').pop(), bytes: entry.decodedBodySize })));
    assert.ok(assets.some(item => item.file?.endsWith('.js') && item.bytes > 0));
    console.log(JSON.stringify({ mode, path: new URL(page.url()).pathname, files: assets.length,
      bytes: assets.reduce((sum, item) => sum + item.bytes, 0), assets }));
  } finally { await close(); }
}
