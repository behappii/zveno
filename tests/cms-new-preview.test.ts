import assert from 'node:assert/strict';
import test from 'node:test';
import { toCanvas } from '../modules/cms/src/builder-adapter.ts';
import { MemoryEntryStore } from '../modules/cms/src/entries/store.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import type { Database } from '../packages/db/src/index.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { MemorySettingsStore } from '../packages/kernel/src/settings/store.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';
import { siteConfig } from '../site.config.ts';
import { origin, password } from './helpers/app.ts';

test('new CMS pages and posts preview unsaved content through the active theme', async (t) => {
  const entries = new MemoryEntryStore();
  const authStore = new MemoryAuthStore();
  authStore.users.push({ id: 1, email: 'author@example.test', passwordHash: await hashPassword(password), role: 'author' });
  // The CMS startup check sees no existing pages. Rendering the unsaved draft needs no entry write.
  const db = { select: () => ({ from: () => ({ where: async () => [] }) }) } as unknown as Database;
  const rendered: { template: string; input: TemplateProps }[] = [];
  const { app } = await createApp({ ...siteConfig, modules: [createCmsModule({ entryStore: entries })] }, {
    adminDir: null,
    logger: false,
    database: { db, close: async () => {} },
    authStore,
    settingsStore: new MemorySettingsStore(),
    public: {
      assetBase: '/active-theme',
      render(template, input) {
        rendered.push({ template, input: input as TemplateProps });
        return {
          head: '<link rel="canonical" href="/saved"><meta property="og:title" content="Public headline">',
          body: '<a href="/en/rss.xml">RSS</a><p>Unsaved preview</p>',
        };
      },
    },
  });
  t.after(() => app.close());

  const login = await app.inject({
    method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { email: 'author@example.test', password },
  });
  assert.equal(login.statusCode, 200, login.body);
  const session = login.cookies.find(({ name }) => name === 'zveno_session');
  assert.ok(session);
  const headers = { origin, cookie: `zveno_session=${session.value}`, 'x-csrf-token': login.json().csrfToken as string };
  const document = toCanvas([{ type: 'hero', version: 1, props: { title: 'Preview block' } }]);
  const authorPayload = { locale: 'en', title: ' Unsaved page ', slug: '', data: { subtitle: ' Draft subtitle ' }, document };
  const preview = (overrides: Record<string, unknown> = {}, requestHeaders: Record<string, string> = headers, type = 'page') =>
    app.inject({ method: 'POST', url: `/api/cms/preview/${type}`, headers: requestHeaders, payload: { ...authorPayload, ...overrides } });

  const page = await preview();
  assert.equal(page.statusCode, 200, page.body);
  assert.equal(page.headers['cache-control'], 'private, no-store');
  assert.equal(page.headers.vary, 'Cookie');
  assert.equal(page.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  const { html } = page.json();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /href="\/cms-assets\/canvas.css"/);
  const stylesheet = await app.inject({ url: '/cms-assets/canvas.css' });
  assert.equal(stylesheet.statusCode, 200, stylesheet.body);
  assert.match(stylesheet.headers['content-type']!, /^text\/css/);
  assert.match(stylesheet.body, /\[data-builder-selected\]/);
  assert.match(html, /<a>RSS<\/a><p>Unsaved preview<\/p>/);
  assert.doesNotMatch(html, /canonical|og:title|\/en\/rss\.xml/);
  assert.equal(rendered[0].template, 'cms/page');
  assert.equal(rendered[0].input.canvasPreview, true);
  assert.equal(rendered[0].input.entry?.title, 'Unsaved page');
  assert.equal(rendered[0].input.entry?.slug, '');
  assert.equal(rendered[0].input.entry?.status, 'draft');
  assert.deepEqual(rendered[0].input.entry?.data, { subtitle: 'Draft subtitle' });
  assert.deepEqual(rendered[0].input.entry?.blocks[0], {
    type: 'hero', version: 1, props: { title: 'Preview block' }, previewId: document.roots[0].id,
  });

  const post = await preview({ title: '', data: { excerpt: 'A new post' }, document: toCanvas([]) }, headers, 'post');
  assert.equal(post.statusCode, 200, post.body);
  assert.equal(rendered[1].template, 'cms/post');
  assert.equal(rendered[1].input.canvasPreview, true);
  assert.equal(rendered[1].input.entry?.title, '');
  assert.equal(rendered[1].input.entry?.slug, '');
  assert.deepEqual(rendered[1].input.entry?.data, { excerpt: 'A new post' });
  assert.equal((await preview({}, headers, 'post')).statusCode, 400);

  assert.equal((await preview({}, { origin })).statusCode, 401);
  assert.equal((await preview({}, { origin, cookie: headers.cookie })).statusCode, 403);
  assert.equal((await preview({}, { ...headers, origin: 'https://other.example.test' })).statusCode, 403);
  const node = document.roots[0];
  for (const fields of [
    { locale: 'zz' }, { slug: 'a/b' }, { slug: 'admin' }, { data: { subtitle: 123 } }, { type: 'post' },
    { document: { ...document, roots: [node, node] } },
    ...[
      { type: 'cms/missing' }, { type: 'builder/heading' }, { version: 99 }, { style: {} }, { children: [] },
      { type: 'cms/rich-text', props: { doc: { type: 'doc', html: '<b>raw HTML</b>' } } },
    ].map((patch) => ({ document: { ...document, roots: [{ ...node, ...patch }] } })),
  ]) {
    const response = await preview(fields);
    assert.equal(response.statusCode, 400, JSON.stringify(fields) + ': ' + response.body);
  }
  const reader = await preview({ mode: 'reader' });
  assert.equal(reader.statusCode, 200, reader.body);
  assert.equal(rendered.length, 3);
  assert.equal(rendered[2].input.canvasPreview, true);
  assert.deepEqual(rendered[2].input.entry?.blocks[0], {
    type: 'hero', version: 1, props: { title: 'Preview block' },
  });
  assert.deepEqual(await entries.list({ page: 1, perPage: 10 }), { items: [], total: 0 });
});
