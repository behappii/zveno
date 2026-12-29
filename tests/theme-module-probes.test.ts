import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { defineModule, defineSiteConfig, type TemplateSample } from '@zveno/module-kit';
import type { ContentEntry, ThemeManifest } from '@zveno/theme-kit';
import { createApp } from '../packages/kernel/src/index.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { MemoryMediaStore } from '../packages/kernel/src/media/store.ts';
import { MemorySettingsStore } from '../packages/kernel/src/settings/store.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { multipart } from './helpers/multipart.ts';
import { zip } from './helpers/zip.ts';

const origin = 'http://127.0.0.1:3000';
const password = 'testing theme installation';
const accent = '#225544';
const site = { name: 'Third-party shop', locales: ['de', 'es'], defaultLocale: 'es' };

function product(locale: string, sku: string): ContentEntry {
  return {
    id: sku === 'BOOK' ? 1 : 2,
    type: 'product', locale, translationGroup: sku, slug: sku.toLowerCase(), title: sku,
    status: 'published', blocks: [], data: { sku, price: 2500 },
  };
}

const productSample: TemplateSample = ({ locale }) => [
  { entry: product(locale, 'BOOK'), currency: 'EUR' },
  { entry: product(locale, 'GIFT'), currency: 'EUR' },
];

const archiveSample: TemplateSample = ({ locale, archiveMode }) => {
  const entry = product(locale, 'BOOK');
  if (archiveMode === 'full') return { entry: null, entries: [entry] };
  const { blocks: _blocks, status: _status, ...card } = entry;
  return {
    entry: null,
    archive: { items: [card], pagination: { page: 1, perPage: 12, pages: 2, total: 14, next: '/catalog?page=2' } },
  };
};

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  publicPrefixes: ['shop'],
  templates: { product: 'Product.svelte', archive: 'Archive.svelte', '404': 'NotFound.svelte' },
  optionalTemplates: { offers: 'Offers.svelte' },
  templateSamples: {
    product: productSample, archive: archiveSample,
    '404': () => ({ entry: null, missingSku: 'MISSING' }),
  },
  public(app, context) {
    app.get('/shop/book', async (request, reply) => {
      const theme = await context.public.forRequest(request);
      const locale = context.site.defaultLocale;
      const result = await theme.render('shop/product', {
        entry: product(locale, 'BOOK'), currency: 'EUR', locale, assetBase: theme.assetBase,
        site: { name: context.site.name, locales: context.site.locales, defaultLocale: locale },
      });
      return reply.type('text/html').send(result.body);
    });
    app.get('/shop/offers', async (request) => {
      const theme = await context.public.forRequest(request);
      if (!theme.supports?.('shop/offers')) return 'Shop offers fallback';
      return (await theme.render('shop/offers', {})).body;
    });
  },
});

function themeManifest(name: string, version: string, archiveMode?: 'paged'): ThemeManifest {
  return {
    name, version, label: name, description: 'A standalone shop theme',
    ...(archiveMode ? { archiveMode } : {}),
    templates: ['shop/product', 'shop/archive', 'shop/404'],
    blocks: [],
    settings: { accent: { type: 'color', label: 'Accent', default: accent, presets: [{ value: accent, label: 'Green' }], contrastWith: [] } },
  };
}

function strictRenderer(manifest: ThemeManifest, rejectedSku: string | null = null) {
  return `
    import assert from 'node:assert/strict';
    export function render(template, props) {
      switch (template) {
        case 'shop/product':
          assert.equal(props.entry.type, 'product');
          assert.equal(props.entry.locale, props.locale);
          assert.equal(typeof props.entry.data.sku, 'string');
          assert.equal(props.entry.data.price, 2500);
          assert.notEqual(props.entry.data.sku, ${JSON.stringify(rejectedSku)}, 'Unsupported product sample');
          assert.equal(props.currency, 'EUR');
          break;
        case 'shop/archive':
          assert.equal(props.entry, null);
          if (${manifest.archiveMode === 'paged'}) {
            assert.equal(props.entries, undefined);
            assert.equal(props.archive.items[0].data.sku, 'BOOK');
            assert.equal(props.archive.items[0].locale, props.locale);
            assert.equal(props.archive.items[0].blocks, undefined);
            assert.equal(props.archive.pagination.next, '/catalog?page=2');
          } else {
            assert.equal(props.archive, undefined);
            assert.equal(props.entries[0].data.sku, 'BOOK');
            assert.equal(props.entries[0].locale, props.locale);
            assert.deepEqual(props.entries[0].blocks, []);
          }
          break;
        case 'shop/404':
          assert.equal(props.entry, null);
          assert.equal(props.missingSku, 'MISSING');
          break;
        default:
          throw new Error('Offers can only be rendered with live data');
      }
      assert.equal(props.site.name, 'Third-party shop');
      assert.deepEqual(props.site.locales, ['de', 'es']);
      assert.equal(props.site.defaultLocale, 'es');
      assert.equal(props.locale, 'es');
      assert.equal('modules' in props.site, false);
      assert.equal('coreMigrations' in props.site, false);
      assert.equal(props.assetBase, '/themes/${manifest.name}/${manifest.version}/assets');
      assert.equal(props.themeSettings.accent, '${accent}');
      return { head: '', body: '${manifest.name}@${manifest.version}' };
    }
  `;
}

async function startShop(t: TestContext, defaultRenderer: string) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-shop-probes-'));
  let server: FastifyInstance | undefined;
  t.after(async () => {
    try { await server?.close(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  const dir = join(root, 'default', '1.0.0');
  await mkdir(join(dir, 'server'), { recursive: true });
  await writeFile(join(dir, 'theme.json'), JSON.stringify(themeManifest('default', '1.0.0')));
  await writeFile(join(dir, 'server/index.js'), defaultRenderer);
  const store = new MemoryThemeStore();
  const authStore = new MemoryAuthStore();
  authStore.users.push({
    id: 1, email: 'admin@example.test', passwordHash: await hashPassword(password), role: 'admin', ownerEpoch: randomUUID(),
  });
  const { app } = await createApp(defineSiteConfig({ ...site, modules: [shop], coreMigrations: [] }), {
    themes: { root, store, allowCodeInstall: true },
    configureServer: (app) => { server = app; },
    authStore, mediaStore: new MemoryMediaStore(), settingsStore: new MemorySettingsStore(),
    adminDir: null, islandsDir: join(root, 'islands'), logger: false,
    storageEnv: { kind: 'disk', uploadsDir: join(root, 'uploads') },
    env: { publicOrigin: origin, production: false, trustProxy: false },
  });

  async function adminHeaders() {
    const login = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin },
      payload: { email: 'admin@example.test', password },
    });
    assert.equal(login.statusCode, 200, login.body);
    const cookie = login.cookies.find(({ name }) => name === 'zveno_session');
    assert.ok(cookie);
    const { csrfToken } = login.json<{ csrfToken: string }>();
    return { origin, cookie: `zveno_session=${cookie.value}`, 'x-csrf-token': csrfToken };
  }

  return { app, store, root, adminHeaders };
}

test('cold start probes required third-party templates with module samples and site props', async (t) => {
  const { app, store } = await startShop(t, strictRenderer(themeManifest('default', '1.0.0')));
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'default' });
  const product = await app.inject('/shop/book');
  assert.equal(product.statusCode, 200, product.body);
  assert.equal(product.body, 'default@1.0.0');
  const offers = await app.inject('/shop/offers');
  assert.equal(offers.statusCode, 200, offers.body);
  assert.equal(offers.body, 'Shop offers fallback');
});

test('theme ZIP installation and activation require module samples and preserve the active theme on failure', async (t) => {
  const { app, store, root, adminHeaders } = await startShop(t, 'export function render() { return { head: "", body: "default" }; }');
  const headers = await adminHeaders();

  function upload(manifest: ThemeManifest, code: string) {
    const data = zip([
      { name: 'theme.json', data: JSON.stringify(manifest) },
      { name: 'server/index.js', data: code },
      { name: 'assets/shop.css', data: 'body {}' },
    ]);
    const form = multipart([{ name: 'file', filename: 'shop.zip', type: 'application/zip', data }]);
    return app.inject({ method: 'POST', url: '/api/themes', headers: { ...headers, 'content-type': form.contentType }, payload: form.payload });
  }

  const manifest = themeManifest('shop-theme', '1.0.0', 'paged');
  manifest.templates.push('shop/offers');
  const installed = await upload(manifest, strictRenderer(manifest));
  assert.equal(installed.statusCode, 201, installed.body);
  const activated = await app.inject({ method: 'POST', url: '/api/themes/shop-theme/activate', headers });
  assert.equal(activated.statusCode, 200, activated.body);

  const update = { ...manifest, version: '1.1.0' };
  const rejected = await upload(update, strictRenderer(update, 'GIFT'));
  assert.equal(rejected.statusCode, 400, rejected.body);
  assert.match(rejected.json<{ error: { message: string } }>().error.message, /Unsupported product sample/);
  assert.deepEqual(await store.getSetting('theme.active'), { name: 'shop-theme' });
  assert.equal((await store.get('shop-theme'))?.version, '1.0.0');
  await assert.rejects(access(join(root, 'shop-theme', '1.1.0')), { code: 'ENOENT' });
  const asset = await app.inject('/themes/shop-theme/1.0.0/assets/shop.css');
  assert.equal(asset.statusCode, 200, asset.body);
  const product = await app.inject('/shop/book');
  assert.equal(product.statusCode, 200, product.body);
  assert.equal(product.body, 'shop-theme@1.0.0');
});
