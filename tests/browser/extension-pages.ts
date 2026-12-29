// Use a disposable PostgreSQL database via TEST_DATABASE_URL. All content and keys are generated for this run.
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import { chromium, type Page } from 'playwright';
import { releaseHostFixture } from '../helpers/extension-host.ts';
import { publishIsland } from '../helpers/extension-island.ts';

const cleanup: Array<() => void | Promise<void>> = [];
const errors: string[] = [];
const metrics: unknown[] = [];

function watch(page: Page) {
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
  });
}

async function measure(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  const files = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry as PerformanceResourceTiming)
    .filter(entry => /^\/(?:admin\/assets|_extensions)\//.test(new URL(entry.name).pathname))
    .map(entry => ({ name: new URL(entry.name).pathname, bytes: entry.decodedBodySize })));
  metrics.push({ name, files: files.length, bytes: files.reduce((total, f) => total + f.bytes, 0),
    js: files.filter(f => f.name.endsWith('.js')).reduce((total, f) => total + f.bytes, 0) });
  return files;
}

async function run() {
  const host = await releaseHostFixture({ after(fn) { cleanup.unshift(fn); } });
  const shell = await host.shell();
  const { publish, temp } = host.publisher;
  const cms = await publish('modules/cms');
  const builder = await publish('modules/builder');
  const users = await publish('modules/site-users');
  const theme = await publish('packages/theme-default');
  const plain = await publish('packages/theme-plain');
  const copy = join(temp, 'cms-update');
  await cp('modules/cms', copy, { recursive: true,
    filter: path => !['node_modules', 'dist', '.env'].includes(basename(path)) });
  for (const legal of ['LICENSE', 'THIRD_PARTY_NOTICES']) await copyFile(legal, join(copy, legal));
  const nextVersion = cms.manifest.version.split('.').map((part, i) => i === 2 ? String(Number(part) + 1) : part).join('.');
  for (const file of ['package.json', 'extension.json', 'src/index.ts']) {
    const path = join(copy, file);
    const original = await readFile(path, 'utf8');
    const changed = original.replace(/(\bversion["']?:\s*["'])[^"']+/, '$1' + nextVersion);
    assert.notEqual(changed, original);
    await writeFile(path, changed);
  }
  const screen = join(copy, 'admin/EntryPage.svelte');
  const source = await readFile(screen, 'utf8');
  assert.match(source, /aria-label=\{section\.titleInput\}/);
  await writeFile(screen, source.replace('aria-label={section.titleInput}', 'aria-label={section.titleInput + " v2"}'));
  const update = await publish(copy);
  assert.notEqual(update.sha256, cms.sha256);

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  cleanup.unshift(() => browser.close());
  await host.accept([]);
  const emptyMs = await host.start();
  const empty = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(empty);
  await empty.goto(host.origin + '/admin');
  await empty.locator('input[type="password"]').waitFor();
  assert.ok((await measure(empty, 'login')).every(f => !f.name.startsWith('/_extensions/')));
  await empty.close();

  const counter = await publishIsland(host.publisher);
  const first = await host.accept([cms, builder, users, theme, counter]);
  const defaultMs = await host.start();
  const island = await browser.newPage({ viewport: { width: 390, height: 900 } });
  watch(island);
  await island.goto(host.origin + '/_site/counter');
  await island.getByRole('button', { name: '1' }).press('Enter');
  await island.getByRole('button', { name: '2' }).waitFor({ timeout: 2_000 });
  await island.close();
  async function signIn(page: Page, role = 'admin') {
    await page.goto(host.origin + '/admin');
    await page.locator('input[type="email"]').fill(role + '@zveno.local');
    const pass = page.locator('input[type="password"]');
    await pass.fill(host.password);
    await pass.press('Enter');
    await page.getByRole('button', { name: 'Войти', exact: true }).waitFor({ state: 'hidden' });
  }
  const old = [];
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    watch(page);
    await signIn(page);
    const denied = await browser.newPage({ viewport: { width, height: 900 } });
    watch(denied);
    await signIn(denied, 'author');
    await denied.goto(host.origin + '/admin/builder/pages');
    await denied.getByText('Доступ запрещён', { exact: true }).waitFor();
    assert.ok((await measure(denied, 'denied-' + width)).every(f => !f.name.includes(builder.sha256)));
    await denied.close();

    // Interrupt a single request to a signed entry. The first navigation must stay usable.
    const retry = await context.newPage();
    watch(retry);
    let unblock!: () => void;
    const offline = new Promise<void>(resolve => { unblock = resolve; });
    await retry.route('**/' + builder.sha256 + '/admin/index.js', async route => {
      await offline;
      await route.abort('internetdisconnected');
    }, { times: 1 });
    try {
      await retry.goto(host.origin + '/admin/builder/pages', { waitUntil: 'domcontentloaded' });
      await retry.getByText('Загрузка раздела…', { exact: true }).waitFor();
    } finally { unblock(); }
    await retry.getByRole('button', { name: 'Повторить' }).press('Enter');
    await retry.getByRole('button', { name: 'Новая страница', exact: true }).waitFor();
    await retry.close();
    await page.goto(host.origin + '/admin/builder/pages');
    await page.getByRole('button', { name: 'Новая страница', exact: true }).press('Enter');
    const heading = page.getByRole('textbox', { name: 'Заголовок страницы' });
    await heading.waitFor();
    assert.ok(await heading.evaluate(node => node === document.activeElement));
    assert.ok((await measure(page, 'builder-' + width)).every(f => !f.name.includes(cms.sha256)));
    await heading.fill('Пример ' + width);
    await page.getByRole('textbox', { name: 'Адрес страницы' }).fill('sample-' + width);
    await page.getByRole('button', { name: 'Создать страницу' }).press('Enter');
    await page.waitForURL(/\/admin\/builder\/pages\/\d+/);
    await page.reload();
    await page.getByRole('button', { name: 'Сохранить', exact: true }).waitFor();
    assert.ok((await measure(page, 'builder-edit-' + width)).every(f => !f.name.includes(cms.sha256)));
    await page.goto(host.origin + '/admin/cms/pages/new');
    const title = page.getByRole('textbox', { name: 'Заголовок страницы', exact: true });
    await title.waitFor();
    const files = await measure(page, 'cms-new-' + width);
    assert.ok(files.some(f => f.name.includes(cms.sha256)) && files.every(f => !f.name.includes(builder.sha256)));
    await title.fill('Несохранённая страница ' + width);
    const written: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/api/cms/entries')) {
        written.push(request.headers()['x-zveno-generation']);
      }
    });
    old.push({ page, width, title, written });
    if (process.env.BROWSER_RESULT_DIR) await page.screenshot({ path: join(process.env.BROWSER_RESULT_DIR, 'cms-' + width + '.png') });
  }
  async function checkPublic() {
    const page = await browser.newPage({ javaScriptEnabled: false });
    watch(page);
    const response = await page.goto(host.origin + '/account/login');
    assert.equal(response?.status(), 200);
    await page.locator('input[type="password"]').waitFor();
    assert.equal(await page.locator('script[src]').count(), 0);
    await page.close();
  }
  await checkPublic();
  const second = await host.accept([update, builder, users, theme, counter]);
  const updateMs = await host.start();
  const api = await host.get('/api/health');
  assert.equal(api.headers.get('x-zveno-generation'), second.id);
  assert.ok((await api.json()).modules.includes('cms@' + nextVersion));
  for (const { page, width, title, written } of old) {
    const save = page.getByRole('button', { name: 'Сохранить', exact: true });
    const result = page.waitForResponse(response => response.url().endsWith('/api/cms/entries'));
    await save.press('Enter');
    assert.equal((await result).status(), 409);
    const reload = page.getByRole('button', { name: 'Перечитать данные' });
    await reload.waitFor();
    assert.equal(await title.inputValue(), 'Несохранённая страница ' + width);
    assert.deepEqual(written, [first.id]);
    if (process.env.BROWSER_RESULT_DIR) await page.screenshot({ path: join(process.env.BROWSER_RESULT_DIR, 'conflict-' + width + '.png') });
    page.on('dialog', dialog => dialog.accept());
    await reload.press('Enter');
    const current = page.getByRole('textbox', { name: 'Заголовок страницы v2', exact: true });
    await current.fill('Проверено ' + width);
    const accepted = page.waitForResponse(response => response.url().endsWith('/api/cms/entries') && response.request().method() === 'POST');
    await save.press('Enter');
    assert.ok((await accepted).ok());
    assert.deepEqual(written, [first.id, second.id]);
    await page.waitForURL(/\/admin\/cms\/pages\/\d+/);
    await page.reload();
    await current.waitFor();
    assert.equal(await current.inputValue(), 'Проверено ' + width);
    await measure(page, 'cms-edit-' + width);
    await page.close();
  }
  await host.accept([update, builder, users, plain, counter]);
  const plainMs = await host.start();
  await checkPublic();
  assert.equal(await host.shell(), shell);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ emptyMs, defaultMs, updateMs, plainMs, metrics }, null, 2));
}

try { await run(); } finally {
  for (const action of cleanup) await action();
}
