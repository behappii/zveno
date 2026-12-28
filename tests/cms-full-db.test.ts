import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DOMParser, type Document, type Element } from '@xmldom/xmldom';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { createUser, schema as tables, type Database } from '../packages/db/src/index.ts';
import { PostgresMediaStore } from '../packages/kernel/src/media/store-postgres.ts';
import type { MediaView } from '../packages/kernel/src/media/service.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { createApp, type CreateAppOptions } from '../packages/kernel/src/index.ts';
import { MemorySettingsStore } from '../packages/kernel/src/settings/store.ts';
import { PostgresThemeStore } from '../packages/kernel/src/themes/store-postgres.ts';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import { hashPassword } from '../packages/kernel/src/auth/passwords.ts';
import { escapeHtml, type TemplateProps } from '../packages/theme-kit/src/index.ts';
import type { Role, SiteConfig } from '../packages/module-kit/src/index.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { editorial } from '../modules/cms/src/editorial.ts';
import { defineBlock } from '../modules/cms/src/blocks/define.ts';
import { PostgresEntryStore } from '../modules/cms/src/entries/store-postgres.ts';
import { PostgresSearchStore } from '../modules/cms/src/search/store-postgres.ts';
import type { MenuItem, SiteSettings } from '../modules/cms/src/site/types.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { PostgresBuilderStore } from '../modules/builder/src/store-postgres.ts';
import type { RevisionSnapshot, RevisionAction } from '../modules/cms/src/revisions/types.ts';
import type { SubmissionDetail, SubmissionList } from '../modules/cms/src/forms/types.ts';
import { siteConfig } from '../site.config.ts';
import { testSchema } from './helpers/database.ts';
import { png } from './helpers/images.ts';
import { multipart } from './helpers/multipart.ts';
import { createLegacySite, openLegacySite } from './helpers/legacy-site.ts';

const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };
const origin = 'http://example.test';
const password = 'cms-db-fixture-password';
const legacyBlocks = [{ type: 'legacy-block', version: 3, props: { message: 'Keep me' } }];

type Entry = Pick<RevisionSnapshot, 'title' | 'data' | 'blocks' | 'seo' | 'termIds'> & {
  id: number;
  publicPath: string;
  updatedAt: string;
  status: 'draft' | 'published';
  translationGroup: string;
};
type Term = { id: number; translationGroup: string };
type Revision = { id: number; action: RevisionAction };
type RevisionDetail = Revision & { snapshot: RevisionSnapshot };

test('the legacy site reads its content and files after reopening', postgresOnly, async (t) => {
  const { url, connect } = await testSchema(t);
  const root = await mkdtemp(join(tmpdir(), 'zveno-legacy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = connect();
  const fixture = await createLegacySite({ db, url, root });
  const app = await openLegacySite(db, root);
  t.after(() => app.close());

  const get = async (path: string, headers?: Record<string, string>, status = 200) => {
    const response = await app.inject({ url: path, headers });
    assert.equal(response.statusCode, status, `${path}: ${response.body}`);
    return response;
  };
  const { admin, editor, ruId, enId, draftId, imageId, svgUrl } = fixture;
  for (const [headers, role] of [[admin, 'admin'], [editor, 'editor']] as const) {
    const session = await get('/api/auth/session', headers);
    assert.equal(session.json().user.role, role);
  }

  const redirect = await get('/blog/legacy-release-v0', undefined, 301);
  assert.equal(redirect.headers.location, '/blog/legacy-release');
  const ru = await get('/blog/legacy-release');
  assert.match(ru.body, /Контрольная публикация/);
  assert.ok(ru.body.includes('href="/en/blog/legacy-release" hreflang="en"'));
  assert.ok(ru.body.includes(`src="${svgUrl}"`));
  assert.doesNotMatch(ru.body, /Рабочая правка/);
  const en = await get('/en/blog/legacy-release');
  assert.match(en.body, /Legacy publication/);
  await get('/blog/legacy-draft', undefined, 404);

  const entry = async (id: number) => (await get(`/api/cms/entries/${id}`, editor)).json<Entry>();
  const working = await entry(ruId);
  const translation = await entry(enId);
  assert.equal(working.title, 'Рабочая правка');
  assert.equal(working.status, 'published');
  assert.equal(working.translationGroup, translation.translationGroup);
  assert.equal(working.data.imageMediaId, imageId);
  assert.equal(translation.data.imageMediaId, imageId);
  assert.equal((await entry(draftId)).status, 'draft');
  const futureBlock = { type: 'rich-text', version: 99, props: { fixture: ['retain', { version: 99 }] } };
  assert.deepEqual(working.blocks.at(-1), futureBlock);
  const revisionsPath = `/api/cms/entries/${ruId}/revisions`;
  const history = (await get(revisionsPath, editor)).json<{ items: Revision[] }>().items;
  const published = history.find(({ action }) => action === 'publish');
  assert.ok(published);
  const revision = (await get(`${revisionsPath}/${published.id}`, editor)).json<RevisionDetail>();
  assert.equal(revision.snapshot.title, 'Контрольная публикация');
  assert.deepEqual(revision.snapshot.blocks.at(-1), futureBlock);

  const themeList = (await get('/api/themes', admin)).json<{ themes: { name: string; version: string; active: boolean; error: string | null }[] }>();
  assert.deepEqual(themeList.themes.map(({ name, active, error }) => ({ name, active, error })), [
    { name: 'default', active: false, error: null }, { name: 'plain', active: true, error: null },
  ]);
  const plain = themeList.themes[1];
  assert.match((await get(`/themes/plain/${plain.version}/assets/plain.css`)).headers['content-type'] ?? '', /^text\/css/);
  const logo = await get(svgUrl);
  assert.equal(logo.headers['content-type'], 'image/svg+xml');
  assert.match(logo.body, /<svg[\s>]/);
  const media = (await get(`/api/media/${imageId}`, admin)).json<MediaView>();
  assert.deepEqual(media.usage?.map(({ label }) => label).sort(), [
    'Legacy publication (EN)', 'Логотип темы Default', 'Рабочая правка (RU)',
  ]);
  assert.ok(media.variants.length > 0);
  for (const { url: asset, size } of [media, ...media.variants]) {
    assert.equal((await get(asset)).rawPayload.length, size);
  }

  const submissions = '/api/cms/submissions';
  const list = (await get(submissions, admin)).json<SubmissionList>();
  assert.deepEqual(list.items.map(({ locale, status }) => ({ locale, status })).sort((a, b) => a.locale.localeCompare(b.locale)), [
    { locale: 'en', status: 'new' }, { locale: 'ru', status: 'new' },
  ]);
  for (const { id, locale } of list.items) {
    const detail = (await get(`${submissions}/${id}`, admin)).json<SubmissionDetail>();
    assert.equal(detail.email, `${locale}-visitor@example.test`);
  }
});

async function setup(t: test.TestContext, { legacy = false, poolSize = 10, cms = createCmsModule(), injectStores = false,
  logger = false as CreateAppOptions['logger'], archiveMode = undefined as 'paged' | undefined,
  logQuery = undefined as ((query: string) => void) | undefined,
  settingsStore = undefined as CreateAppOptions['settingsStore'],
  supports = undefined as NonNullable<CreateAppOptions['public']>['supports'],
  requestTokenSecret = undefined as string | undefined, extraRoles = [] as Role[] } = {}) {
  const { url, client } = await testSchema(t);
  const pool = postgres(url, {
    max: poolSize,
    connection: { lock_timeout: 2000, idle_in_transaction_session_timeout: 4000 },
  });
  const db = drizzle(pool, { schema: tables, logger: logQuery && { logQuery } });
  const mediaStore = new PostgresMediaStore(db);
  const usageLookups: string[] = [];
  class CustomEntries extends PostgresEntryStore {
    override async findByMediaId(...args: Parameters<PostgresEntryStore['findByMediaId']>) {
      usageLookups.push('cms');
      return super.findByMediaId(...args);
    }
  }
  class CustomBuilder extends PostgresBuilderStore {
    override async findByMediaId(...args: Parameters<PostgresBuilderStore['findByMediaId']>) {
      usageLookups.push('builder');
      return super.findByMediaId(...args);
    }
  }
  const modules = injectStores
    ? withBuilder([createCmsModule({ entryStore: new CustomEntries(db) })], {
        store: new CustomBuilder(db, { exists: (ids, options) => mediaStore.existingIds(ids, options?.transaction) }),
      })
    : [cms];
  let closeApp: (() => Promise<void>) | undefined;
  let uploadsDir: string | undefined;
  t.after(async () => {
    try {
      await closeApp?.();
    } finally {
      try {
        await pool.end({ timeout: 1 });
      } finally {
        if (uploadsDir) await rm(uploadsDir, { recursive: true, force: true });
      }
    }
  });

  const migrations = [...siteConfig.coreMigrations, ...modules.flatMap(module => module.migrations ?? [])];
  let legacyId: number | undefined;
  if (legacy) {
    await runMigrations(migrations.filter(({ id }) => !id.startsWith('cms-') || id === 'cms-0000-content'), url);
    const [page] = await client<{ id: number }[]>`
      INSERT INTO entries (type, locale, translation_group, slug, status, title, data, blocks, published_at)
      VALUES ('page', 'ru', ${randomUUID()}, 'old-page', 'published', 'Legacy page',
        ${client.json({ subtitle: 'Original subtitle' })}, ${client.json(legacyBlocks)}, now())
      RETURNING id
    `;
    legacyId = page.id;
  }
  await runMigrations(migrations, url);

  const passwordHash = await hashPassword(password);
  const emailFor = (role: Role) => `${role}@example.test`;
  for (const role of ['editor', 'author', ...extraRoles] as const) {
    await createUser(db, { email: emailFor(role), role, passwordHash });
  }

  uploadsDir = await mkdtemp(join(tmpdir(), 'zveno-cms-db-'));
  const storage = new DiskStorage(uploadsDir);
  const renders: { template: string; props: TemplateProps }[] = [];
  const { app } = await createApp({ ...siteConfig, modules }, {
    database: { db, close: () => pool.end({ timeout: 1 }) },
    adminDir: null,
    logger,
    storage,
    mediaStore,
    settingsStore,
    env: { publicOrigin: origin, production: false, trustProxy: false, htmlCache: true, requestTokenSecret },
    public: {
      assetBase: '/fixture-assets',
      ...(archiveMode ? { archiveMode } : {}),
      supports,
      render(template, props) {
        const view = props as TemplateProps;
        renders.push({ template, props: view });
        const slugs = view.archive?.items.map(({ slug }) => escapeHtml(slug)).join(',') ?? '';
        const siteName = view.settings['site.name'];
        return { head: '', body: `<main>${slugs}${typeof siteName === 'string' ? escapeHtml(siteName) : ''}</main>` };
      },
    },
  });
  closeApp = () => app.close();

  async function login(role: Role) {
    const response = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { email: emailFor(role), password },
    });
    assert.equal(response.statusCode, 200, response.body);
    const session = response.cookies.find(({ name }) => name === 'zveno_session');
    assert.ok(session);
    return { origin, cookie: `zveno_session=${session.value}`, 'x-csrf-token': response.json<{ csrfToken: string }>().csrfToken };
  }

  const editor = await login('editor');
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object, headers = editor) =>
    app.inject({ method, url: `/api/cms${path}`, headers, payload });

  async function write<T>(method: 'POST' | 'PATCH', path: string, payload: object, status = method === 'POST' ? 201 : 200) {
    const response = await call(method, path, payload);
    assert.equal(response.statusCode, status, `${method} ${path}: ${response.body}`);
    return response.json<T>();
  }

  async function render(path: string, template?: string, status = 200) {
    renders.length = 0;
    const response = await app.inject({ url: path, headers: { host: 'different.example.test' } });
    assert.equal(response.statusCode, status, response.body);
    const rendered = renders.at(-1);
    if (template) assert.equal(rendered?.template, template, path);
    return { html: response.body, props: rendered?.props };
  }

  const publish = (entry: Entry) => write<Entry>('POST', `/entries/${entry.id}/publish`, { expectedUpdatedAt: entry.updatedAt }, 200);
  const post = (payload: object) => write<Entry>('POST', '/entries', { type: 'post', locale: 'ru', ...payload });
  async function uploadImage() {
    const { payload, contentType } = multipart([{ name: 'file', filename: 'social.png', type: 'image/png', data: await png(64, 64) }]);
    const response = await app.inject({ method: 'POST', url: '/api/media', payload, headers: { ...editor, 'content-type': contentType } });
    assert.equal(response.statusCode, 201, response.body);
    const [image] = response.json<{ created: { id: number; url: string }[] }>().created;
    assert.ok(image);
    return image;
  }
  const removeImage = (id: number) => app.inject({ method: 'DELETE', url: `/api/media/${id}`, headers: editor });
  return { app, call, client, legacyId, login, post, publish, render, renders, uploadImage, write, editor, storage, removeImage, mediaStore, usageLookups };
}

function runCmsMigrate(url: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['--no-env-file', 'scripts/cms.mjs', 'migrate', ...args], {
    env: { DATABASE_URL: url }, encoding: 'utf8', timeout: 15_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, stderr: result.stderr.replaceAll(url, '[DATABASE_URL]') };
}

test('CMS migration skips completed backfills and can repair the search index on demand', postgresOnly, async (t) => {
  const { url, client, connect } = await testSchema(t);
  const cmsMigrations = siteConfig.modules.flatMap(module => module.migrations ?? []);
  await runMigrations([...siteConfig.coreMigrations, ...cmsMigrations.filter(({ id }) => id === 'cms-0000-content')], url);
  const [published, noindex] = await client<{ id: number }[]>`
    INSERT INTO entries (type, locale, translation_group, slug, status, title, published_at)
    VALUES ('post', 'en', ${randomUUID()}, 'publication', 'published', 'Orchard publication', now()),
      ('post', 'en', ${randomUUID()}, 'private', 'published', 'Orchard private', now()),
      ('post', 'en', ${randomUUID()}, 'draft', 'draft', 'Orchard draft', NULL)
    RETURNING id
  `;
  await runMigrations([...siteConfig.coreMigrations, ...cmsMigrations], url);
  await client`UPDATE entries SET title = 'Greenhouse working copy' WHERE id = ${published.id}`;
  await client`
    UPDATE revisions SET snapshot = jsonb_set(snapshot, '{seo,noindex}', 'true'::jsonb)
    WHERE entry_id = ${noindex.id}
  `;
  await client`
    INSERT INTO settings (key, locale, value) VALUES
      ('site.name', '', ${client.json('Legacy name')}),
      ('site.name', 'en', ${client.json('Existing translation')})
  `;
  // The legacy CLI completed this task. A missing locale must stay missing.
  await client`INSERT INTO _zveno_migrations (id) VALUES ('cms-localized-settings-v1')`;
  const readSettings = () => client`SELECT locale, value, xmin::text FROM settings WHERE key = 'site.name' ORDER BY locale`;
  const initialSettings = await readSettings();
  const readMarkers = () => client<{ id: string; xmin: string }[]>`
    SELECT id, xmin::text FROM _zveno_migrations
    WHERE id IN ('cms-localized-settings-v1', 'cms-search-index-v1') ORDER BY id
  `;
  const [localizedMarker] = await readMarkers();
  const migrate = (...args: string[]) => {
    const { status, stderr } = runCmsMigrate(url, ...args);
    assert.equal(status, 0, stderr);
  };
  const search = new PostgresSearchStore(connect(), siteConfig);
  const find = (q: string) => search.search({ locale: 'en', q, page: 1, perPage: 20 });
  const expected = { total: 1, items: [{ title: 'Orchard publication', href: '/en/blog/publication', excerpt: '' }] };
  const readIndex = () => client<{ entry_id: number; xmin: string }[]>`
    SELECT entry_id, xmin::text FROM entry_search ORDER BY entry_id
  `;

  await client`ALTER TABLE entry_search ADD CONSTRAINT fixture_reject_index_write CHECK (false)`;
  const failed = runCmsMigrate(url);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /fixture_reject_index_write/);
  assert.deepEqual([...(await readMarkers())], [localizedMarker]);
  assert.equal((await readIndex()).length, 0);
  await client`ALTER TABLE entry_search DROP CONSTRAINT fixture_reject_index_write`;

  migrate();
  const index = await readIndex();
  assert.deepEqual(index.map(row => row.entry_id), [published.id]);
  assert.deepEqual(await find('orchard'), expected);
  assert.deepEqual(await find('greenhouse'), { total: 0, items: [] });
  const markers = await readMarkers();
  migrate();
  assert.deepEqual(await readIndex(), index, 'unchanged migration must preserve the index row xmin');
  assert.deepEqual(markers.map(row => row.id), ['cms-localized-settings-v1', 'cms-search-index-v1']);
  assert.deepEqual(await readMarkers(), markers);
  assert.deepEqual(markers[0], localizedMarker);
  assert.deepEqual(await readSettings(), initialSettings);

  await client`DELETE FROM entry_search WHERE entry_id = ${published.id}`;
  migrate();
  assert.equal((await readIndex()).length, 0);
  migrate('--force-backfill', 'cms-search-index');
  assert.deepEqual(await find('orchard'), expected);
  assert.deepEqual((await readIndex()).map(row => row.entry_id), [published.id]);
  assert.deepEqual((await readMarkers())[0], localizedMarker);
  assert.deepEqual(await readSettings(), initialSettings);
});

test('CMS localized settings backfill retries after invalid legacy data is corrected', postgresOnly, async (t) => {
  const { url, client } = await testSchema(t);
  await runMigrations(siteConfig.coreMigrations, url);
  await client`
    INSERT INTO settings (key, locale, value) VALUES
      ('site.name', '', ${client.json({ title: 'Invalid legacy name' })}),
      ('site.name', 'en', ${client.json('Existing translation')})
  `;
  const readSettings = () => client<{ locale: string; value: unknown; xmin: string }[]>`
    SELECT locale, value, xmin::text FROM settings WHERE key = 'site.name' ORDER BY locale
  `;
  const readMarker = () => client`SELECT id FROM _zveno_migrations WHERE id = 'cms-localized-settings-v1'`;
  const invalidSettings = await readSettings();
  const failed = runCmsMigrate(url);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /Invalid legacy site\.name/);
  assert.equal((await readMarker()).length, 0);
  assert.deepEqual(await readSettings(), invalidSettings);

  const legacyValue = { value: 'Legacy name' };
  await client`UPDATE settings SET value = ${client.json(legacyValue)} WHERE key = 'site.name' AND locale = ''`;
  const [legacy, translated] = await readSettings();
  const retried = runCmsMigrate(url);
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal((await readMarker()).length, 1);
  const [original, english, russian] = await readSettings();
  assert.deepEqual(original, legacy);
  assert.deepEqual(english, translated);
  assert.deepEqual({ locale: russian.locale, value: russian.value }, { locale: 'ru', value: legacyValue.value });
});

test('photo previews read media once without scanning revisions and deletion still checks history', postgresOnly, async (t) => {
  const queries: string[] = [];
  const f = await setup(t, { poolSize: 1, injectStores: true, logQuery: sql => queries.push(sql) });
  const { id } = await f.uploadImage();
  const entry = await f.post({
    slug: 'photos', title: 'Photos',
    blocks: [{ type: 'image', version: 2, props: { image: { mediaId: id } } }],
  });
  await f.write<Entry>('PATCH', `/entries/${entry.id}`, { blocks: [], expectedUpdatedAt: entry.updatedAt });
  const ids = [id];
  for (let i = 1; i <= 20; i++) {
    const name = `photo-${i}.png`;
    const image = await f.mediaStore.insert({
      key: name, originalName: name, mime: 'image/png', size: 10, width: 20, height: 30,
      alt: { ru: name }, variants: [], uploadedBy: null,
    });
    ids.push(image.id);
  }
  const deleting = ids.pop()!;
  await f.mediaStore.reserveRemoval(deleting, async () => {});

  for (const requested of [[id], ids, [...ids, id, deleting, deleting + 1]]) {
    queries.length = 0;
    const response = await f.app.inject({ url: `/api/media/previews?ids=${requested.join(',')}`, headers: f.editor });
    assert.equal(response.statusCode, 200, response.body);
    const result = response.json<{ items: { id: number }[] }>().items;
    assert.deepEqual(result.map(item => item.id).sort((a, b) => a - b), requested.length === 1 ? [id] : ids);
    assert.equal(queries.filter(sql => /from "media"/i.test(sql)).length, 1);
    assert.doesNotMatch(queries.join('\n'), /"entries"|"revisions"/);
    assert.deepEqual(f.usageLookups, []);
  }

  const detail = await f.app.inject({ url: `/api/media/${id}`, headers: f.editor });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.ok(detail.json<MediaView>().usage?.length);
  assert.deepEqual(f.usageLookups.sort(), ['builder', 'cms']);
  f.usageLookups.length = 0;
  assert.equal((await f.removeImage(id)).statusCode, 409);
  assert.deepEqual(f.usageLookups.sort(), ['builder', 'cms']);
});

test('explicit PostgreSQL stores share the removal transaction with a single connection', postgresOnly, async (t) => {
  const f = await setup(t, { poolSize: 1, injectStores: true });
  const { id } = await f.uploadImage();
  const response = await f.removeImage(id);
  assert.equal(response.statusCode, 204, response.body);
  assert.deepEqual(f.usageLookups.sort(), ['builder', 'cms']);
});

test('a PostgreSQL adapter from another application cannot participate in media transactions', postgresOnly, async (t) => {
  const first = await testSchema(t);
  const other = await testSchema(t);
  const db = first.connect();
  const foreign = other.connect();
  for (const fixture of [first, other]) {
    await runMigrations(siteConfig.coreMigrations, fixture.url);
    await fixture.client`INSERT INTO media (id, key, original_name, mime, size, width, height)
      VALUES (1, ${fixture.schema}, 'same.png', 'image/png', 1, 1, 1)`;
  }
  const root = await mkdtemp(join(tmpdir(), 'zveno-other-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const start = async (modules: SiteConfig['modules'], extra: CreateAppOptions = {}) => {
    const { app } = await createApp({ ...siteConfig, modules }, {
      database: { db, close: async () => {} }, logger: false, adminDir: null, ...extra,
    });
    await app.close();
  };
  const mismatch = /same database instance/;
  await assert.rejects(start([], { mediaStore: new PostgresMediaStore(foreign) }), mismatch);
  await assert.rejects(start([], { themes: { root, store: new PostgresThemeStore(foreign) } }), mismatch);
  await assert.rejects(start([createCmsModule({ entryStore: new PostgresEntryStore(foreign) })]), mismatch);
  const store = new PostgresBuilderStore(foreign, { exists: async () => new Set() });
  await assert.rejects(start(withBuilder([], { store })), mismatch);
  for (const fixture of [first, other]) {
    const [row] = await fixture.client`SELECT key, deleting FROM media WHERE id = 1`;
    assert.equal(row.key, fixture.schema);
    assert.equal(row.deleting, false);
  }
});

test('removal waits for an in-flight save and then sees its new reference', postgresOnly, async (t) => {
  const f = await setup(t);
  const { id } = await f.uploadImage();
  const existing = f.mediaStore.existingIds.bind(f.mediaStore);
  let deletion: Promise<number> | undefined;
  f.mediaStore.existingIds = async (ids, transaction) => {
    const result = await existing(ids, transaction);
    const [writer] = await (transaction as Database).execute(sql`SELECT pg_backend_pid() AS pid`);
    deletion = Promise.resolve(f.removeImage(id)).then(response => response.statusCode);
    const end = Date.now() + 1500;
    do {
      const [row] = await f.client`SELECT EXISTS (
        SELECT FROM pg_stat_activity WHERE ${Number(writer.pid)}::int = ANY(pg_blocking_pids(pid))
      ) AS waiting`;
      if (row.waiting) return result;
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < end);
    throw new Error('removal did not wait for the saving transaction');
  };
  await f.post({ slug: 'concurrent', title: 'Concurrent', data: { imageMediaId: id } });
  assert.equal(await deletion, 409);
  assert.ok(await f.mediaStore.findById(id));
});

test('media removal prevents new references during storage I/O and survives a partial failure', postgresOnly, async (t) => {
  const f = await setup(t, { poolSize: 1 });
  const { id } = await f.uploadImage();
  const attempt = (slug: string) => f.call('POST', '/entries', {
    type: 'post', locale: 'ru', slug, title: 'Race', data: { imageMediaId: id },
  });
  const remove = f.storage.delete.bind(f.storage);
  let whileDeleting: number | undefined;
  f.storage.delete = async (key) => {
    if (whileDeleting !== undefined) throw new Error('test interruption between variants');
    whileDeleting = (await attempt('during')).statusCode;
    await remove(key);
  };
  assert.equal((await f.removeImage(id)).statusCode, 500);
  assert.equal(whileDeleting, 400);
  assert.equal((await attempt('after')).statusCode, 400);
  const future = await f.call('POST', '/entries', {
    type: 'page', locale: 'ru', slug: 'future', title: 'Future',
    blocks: [{ type: 'unknown', version: 42, props: { nested: [{ mediaId: id }] } }],
  });
  assert.equal(future.statusCode, 400);
  f.storage.delete = remove;
  assert.equal((await f.removeImage(id)).statusCode, 204);
  assert.equal((await f.removeImage(id)).statusCode, 404);
});

test('saved references including previous revisions prevent media removal with one connection', postgresOnly, async (t) => {
  const f = await setup(t, { poolSize: 1 });
  const { id } = await f.uploadImage();
  const entry = await f.post({ slug: 'used', title: 'Used', data: { imageMediaId: id } });
  assert.equal((await f.removeImage(id)).statusCode, 409);
  const current = await f.write<Entry>('PATCH', `/entries/${entry.id}`, { data: {}, expectedUpdatedAt: entry.updatedAt });
  assert.equal((await f.removeImage(id)).statusCode, 409);
  await f.publish(current);
});

test('one CMS definition can serve separate application databases', postgresOnly, async (t) => {
  const cms = createCmsModule();
  const a = await setup(t, { cms });
  const b = await setup(t, { cms });
  const photo = await a.uploadImage();
  const other = await b.uploadImage();
  assert.equal(photo.id, other.id);
  await a.post({ slug: 'first', title: 'First', data: { imageMediaId: photo.id } });
  const used = await a.app.inject({ url: `/api/media/${photo.id}`, headers: a.editor });
  assert.equal(used.json().usage.length, 1);
  const details = await b.app.inject({ url: `/api/media/${other.id}`, headers: b.editor });
  assert.deepEqual(details.json().usage, []);
  await a.app.close();
  const post = await b.publish(await b.post({ slug: 'first', title: 'Second' }));
  assert.equal((await b.render('/blog/first', 'cms/post')).props?.entry?.id, post.id);
});

test('media checks share the write connection even with a saturated pool', postgresOnly, async (t) => {
  const f = await setup(t, { poolSize: 1 });
  const { id } = await f.uploadImage();
  const content = {
    data: { imageMediaId: id },
    seo: { noindex: false, imageMediaId: id },
    blocks: [{ type: 'image', version: 2, props: { image: { mediaId: id, alt: 'Photo' } } }],
  };
  const entries = await Promise.all(['one', 'two'].map(slug => f.post({ slug, title: slug, ...content })));
  const changed = await f.write<Entry>('PATCH', `/entries/${entries[0].id}`, {
    ...content, expectedUpdatedAt: entries[0].updatedAt, title: 'Updated',
  });
  assert.equal((await f.publish(changed)).status, 'published');
  const invalid = await f.call('POST', '/entries', {
    type: 'post', locale: 'ru', slug: 'missing', title: 'Missing', data: { imageMediaId: id + 1 },
  });
  assert.equal(invalid.statusCode, 400);
});

test('reading revision history does not queue behind unrelated CMS writes', postgresOnly, async (t) => {
  const f = await setup(t);
  const entry = await f.post({ slug: 'history', title: 'History' });
  await f.client.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(current_schema()::text, hashtextextended('cms-entry-addresses', 0)))`;
    const path = `/entries/${entry.id}/revisions`;
    const history = await f.call('GET', path);
    assert.equal(history.statusCode, 200, history.body);
    assert.equal((await f.call('GET', `${path}/${history.json().items[0].id}`)).statusCode, 200);
  });
});

test('default CMS publishes posts, translations, category and tag archives with localized SEO', postgresOnly, async (t) => {
  const f = await setup(t);
  const profile = await f.call('GET', '/types');
  assert.equal(profile.statusCode, 200, profile.body);
  const config = profile.json<{ types: { name: string }[]; taxonomies: { name: string }[]; locales: string[]; defaultLocale: string }>();
  assert.deepEqual(config.types.map(({ name }) => name).sort(), ['page', 'post']);
  assert.deepEqual(config.taxonomies.map(({ name }) => name).sort(), ['category', 'tag']);
  assert.equal(config.defaultLocale, 'ru');
  assert.deepEqual(config.locales, ['ru', 'en']);

  const category = await f.write<Term>('POST', '/terms', { taxonomy: 'category', locale: 'ru', name: 'News', slug: 'news' });
  const foreignCategory = await f.write<Term>('POST', `/terms/${category.id}/translations`, { locale: 'en', name: 'English news', slug: 'english-news' });
  assert.equal(foreignCategory.translationGroup, category.translationGroup);
  const tag = await f.write<Term>('POST', '/terms', { taxonomy: 'tag', locale: 'ru', name: 'Release notes', slug: 'releases' });
  const invalidParent = await f.call('PATCH', `/terms/${category.id}`, { parentId: foreignCategory.id });
  assert.equal(invalidParent.statusCode, 422, invalidParent.body);

  const author = await f.login('author');
  const authorTermWrite = await f.call('PATCH', `/terms/${tag.id}`, { name: 'Renamed' }, author);
  assert.equal(authorTermWrite.statusCode, 403, authorTermWrite.body);
  const listedTerms = await f.call('GET', '/terms?taxonomy=category&locale=ru', undefined, author);
  assert.equal(listedTerms.statusCode, 200, listedTerms.body);
  assert.deepEqual(listedTerms.json<{ items: Term[] }>().items.map(({ id }) => id), [category.id]);

  const invalid = await f.call('POST', '/entries', { type: 'post', locale: 'ru', slug: 'bad-term', title: 'Bad term', termIds: [foreignCategory.id] });
  assert.equal(invalid.statusCode, 422, invalid.body);
  const invalidPage = await f.call('POST', '/entries', { type: 'page', locale: 'ru', slug: 'bad-page', title: 'Bad page', termIds: [category.id] });
  assert.equal(invalidPage.statusCode, 422, invalidPage.body);
  const image = await f.uploadImage();
  const post = await f.post({
    slug: 'release',
    title: 'New release',
    data: { excerpt: 'Release summary', kind: 'Changelog', imageMediaId: image.id },
    seo: { title: 'Release SEO title', description: 'Release SEO description', imageMediaId: image.id, noindex: false },
    termIds: [category.id, tag.id],
  });
  assert.equal((await f.app.inject('/blog/release')).statusCode, 404);
  const published = await f.publish(post);
  await f.publish(await f.post({ slug: 'next-release', title: 'Next release' }));
  const ruArchive = await f.render('/blog', 'cms/archive');
  assert.deepEqual(ruArchive.props?.entries?.map(({ slug }) => slug).sort(), ['next-release', 'release']);
  assert.deepEqual((await f.render('/en/blog', 'cms/archive')).props?.entries, []);

  const translate = `/entries/${post.id}/translations`;
  const forbidden = await f.call('POST', translate, { locale: 'en', slug: 'english-release' }, author);
  assert.equal(forbidden.statusCode, 403, forbidden.body);
  const translation = await f.write<Entry>('POST', translate, { locale: 'en', slug: 'english-release' });
  assert.equal(translation.translationGroup, published.translationGroup);
  assert.equal(translation.status, 'draft');
  assert.deepEqual(translation.termIds, []);
  assert.equal((await f.app.inject('/en/blog/english-release')).statusCode, 404);
  const duplicate = await f.call('POST', translate, { locale: 'en', slug: 'duplicate-release' });
  assert.equal(duplicate.statusCode, 409, duplicate.body);
  await f.publish(await f.write<Entry>('PATCH', `/entries/${translation.id}`, {
    expectedUpdatedAt: translation.updatedAt,
    title: 'English release',
    termIds: [foreignCategory.id],
  }));

  const ruPost = await f.render('/blog/release', 'cms/post');
  assert.equal(ruPost.props?.entry?.title, post.title);
  assert.equal((ruPost.props?.entry?.data.cover as { src?: string })?.src, image.url);
  assert.equal(ruPost.props?.navigation?.next?.href, '/blog/next-release');
  assert.ok(ruPost.html.includes('<title>Release SEO title</title>'));
  assert.ok(ruPost.html.includes('content="Release SEO description"'));
  assert.ok(ruPost.html.includes(`property="og:image" content="${origin}${image.url}"`));
  assert.ok(ruPost.html.includes(`rel="canonical" href="${origin}/blog/release"`));
  assert.ok(ruPost.html.includes(`hreflang="en" href="${origin}/en/blog/english-release"`));
  assert.doesNotMatch(ruPost.html, /different\.example\.test/);
  const enPost = await f.render('/en/blog/english-release', 'cms/post');
  assert.equal(enPost.props?.locale, 'en');
  assert.equal(enPost.props?.entry?.title, 'English release');
  assert.equal((await f.app.inject('/en/blog/release')).statusCode, 404);
  assert.deepEqual((await f.render('/en/blog', 'cms/archive')).props?.entries?.map(({ slug }) => slug), ['english-release']);

  // This theme lacks the optional taxonomy template, so the real CMS fallback renders the listings.
  for (const path of ['/category/news', '/tag/releases']) {
    const { html } = await f.render(path);
    assert.ok(html.includes('href="/blog/release"'), path);
    assert.doesNotMatch(html, /next-release|english-release/, path);
  }
  const enCategory = await f.render('/en/category/english-news');
  assert.ok(enCategory.html.includes('href="/en/blog/english-release"'));
  assert.ok(enCategory.html.includes('href="/category/news"'));
  assert.equal((await f.app.inject('/en/category/news')).statusCode, 404);
  const longSlug = 'a'.repeat(200);
  await f.write<Term>('PATCH', `/terms/${foreignCategory.id}`, { slug: longSlug });
  assert.ok((await f.render(`/en/category/${longSlug}`)).html.includes('href="/en/blog/english-release"'));
  assert.equal((await f.app.inject(`/en/category/${longSlug}/extra`)).statusCode, 404);
  const usedTerm = await f.call('DELETE', `/terms/${tag.id}`);
  assert.equal(usedTerm.statusCode, 409, usedTerm.body);
});

function cmsWithProducts() {
  return createCmsModule({ entryExtension: {
    ...editorial,
    contentTypes: [...editorial.contentTypes, { name: 'product', label: 'Товары', path: '/products/:slug', fields: [] }],
    taxonomies: [{ name: 'category', hierarchical: true, contentTypes: ['post', 'product'] }],
  } });
}

test('custom CMS taxonomy archives link to the published type route', postgresOnly, async (t) => {
  const f = await setup(t, { cms: cmsWithProducts(), supports: () => true });
  const category = await f.write<Term>('POST', '/terms', { taxonomy: 'category', locale: 'ru', name: 'News', slug: 'news' });
  await f.publish(await f.post({ type: 'product', slug: 'camera', title: 'Camera', termIds: [category.id] }));
  const archive = await f.render('/category/news', 'cms/taxonomy');
  assert.deepEqual(archive.props?.taxonomy?.items.map(item => item.href), ['/products/camera']);
});

test('custom CMS redirects migrate once per source and free the old page paths', postgresOnly, async (t) => {
  const cms = cmsWithProducts();
  const f = await setup(t, { cms, supports: () => true });
  const ru = await f.publish(await f.post({ type: 'product', slug: 'camera', title: 'Camera' }));
  const en = await f.publish(await f.post({ type: 'product', locale: 'en', slug: 'lens', title: 'Lens' }));
  await f.client`INSERT INTO redirects (from_path, to_path, entry_id) VALUES
    ('/old', '/camera', ${ru.id}), ('/en/', '/en/products/lens', ${en.id})`;
  const job = cms.maintenance.backfills?.find(job => job.id === 'cms-entry-routes');
  assert.ok(job);
  for (let i = 0; i < 2; i++) await drizzle(f.client).transaction(tx => job.run(tx, siteConfig));
  for (const [source, target] of [['/products/old', '/products/camera'], ['/en/products/home', '/en/products/lens']]) {
    const redirect = await f.app.inject(source);
    assert.equal(redirect.statusCode, 301);
    assert.equal(redirect.headers.location, target);
  }
  await f.publish(await f.post({ type: 'page', slug: 'old', title: 'Old page' }));
  assert.equal((await f.render('/old', 'cms/page')).props?.entry?.title, 'Old page');
});

test('custom CMS redirects roll back on a conflict with another product', postgresOnly, async (t) => {
  const cms = cmsWithProducts();
  const f = await setup(t, { cms, supports: () => true });
  const ru = await f.publish(await f.post({ type: 'product', slug: 'camera', title: 'Camera' }));
  await f.post({ type: 'product', slug: 'taken', title: 'Reserved' });
  await f.client`INSERT INTO redirects (from_path, to_path, entry_id) VALUES
    ('/first', '/camera', ${ru.id}), ('/taken', '/camera', ${ru.id})`;
  const job = cms.maintenance.backfills?.find(job => job.id === 'cms-entry-routes');
  assert.ok(job);
  await assert.rejects(drizzle(f.client).transaction(tx => job.run(tx, siteConfig)), /products\/taken/);
  const rows = await f.client`SELECT from_path FROM redirects WHERE entry_id = ${ru.id} ORDER BY from_path`;
  assert.deepEqual(rows.map(row => row.from_path), ['/first', '/taken']);
});

test('custom CMS types recover missing search documents from published revisions', postgresOnly, async (t) => {
  const cms = cmsWithProducts();
  const f = await setup(t, { cms, supports: () => true });
  const product = await f.publish(await f.post({ type: 'product', slug: 'camera', title: 'Camera' }));
  await f.write<Entry>('PATCH', `/entries/${product.id}`, {
    expectedUpdatedAt: product.updatedAt, slug: 'lens', title: 'Lens',
  });
  await f.client`DELETE FROM entry_search WHERE entry_id = ${product.id}`;
  const job = cms.maintenance.backfills?.find(job => job.id === 'cms-search-extra-types');
  assert.ok(job);
  await drizzle(f.client).transaction(tx => job.run(tx, siteConfig));
  const search = await f.render('/search?q=camera', 'cms/search');
  assert.deepEqual(search.props?.search?.items, [{ title: 'Camera', href: '/products/camera', excerpt: '' }]);
});

test('custom CMS paths keep equal slugs distinct across publication, translation and rename', postgresOnly, async (t) => {
  const f = await setup(t, { cms: cmsWithProducts(), supports: () => true });
  const page = await f.publish(await f.post({ type: 'page', slug: 'shared', title: 'Page' }));
  const post = await f.publish(await f.post({ slug: 'shared', title: 'Post' }));
  const product = await f.publish(await f.post({ type: 'product', slug: 'shared', title: 'Telescope' }));
  const checkBuiltIns = async () => {
    assert.equal((await f.render('/shared', 'cms/page')).props?.entry?.id, page.id);
    assert.equal((await f.render('/blog/shared', 'cms/post')).props?.entry?.id, post.id);
  };
  await checkBuiltIns();
  const path = `/entries/${product.id}`;
  const en = await f.write<Entry>('POST', `${path}/translations`, { locale: 'en', slug: 'scope' });
  const ruPath = '/products/shared';
  const enPath = '/en/products/scope';
  assert.equal(en.publicPath, enPath);
  assert.equal((await f.app.inject(enPath)).statusCode, 404);
  assert.deepEqual((await f.render(ruPath, 'cms/page')).props?.translations?.map(link => link.href), [ruPath]);
  await f.publish(await f.write<Entry>('PATCH', `/entries/${en.id}`, {
    expectedUpdatedAt: en.updatedAt, title: 'English telescope',
  }));
  const edit = await f.write<Entry>('PATCH', path, {
    expectedUpdatedAt: product.updatedAt, slug: 'revised', title: 'Working copy',
  });
  const nextPath = '/products/revised';
  assert.equal(edit.publicPath, ruPath);
  assert.equal((await f.app.inject(nextPath)).statusCode, 404);
  const preview = await f.app.inject({ url: `/preview/cms/${product.id}`, headers: f.editor });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.ok(preview.body.includes(`href="/admin/cms/content/product/${product.id}"`));
  assert.equal(f.renders.at(-1)?.props.entry?.title, edit.title);

  for (const [locale, url, id, title] of [
    ['ru', ruPath, product.id, product.title], ['en', enPath, en.id, 'English telescope'],
  ] as const) {
    const { props, html } = await f.render(url, 'cms/page');
    assert.equal(props?.entry?.id, id);
    assert.equal(props?.entry?.title, title);
    assert.deepEqual(props?.translations?.map(link => link.href), [ruPath, enPath]);
    assert.ok(html.includes(`rel="canonical" href="${origin}${url}"`));
    assert.ok(html.includes(`hreflang="en" href="${origin}${enPath}"`));
    const search = await f.render(`${locale === 'ru' ? '' : '/en'}/search?q=telescope`, 'cms/search');
    assert.deepEqual(search.props?.search?.items.map(item => item.href), [url]);
    const sitemap = await f.render(`/sitemap-${locale}.xml`);
    assert.ok(sitemap.html.includes(`<loc>${origin}${url}</loc>`));
    assert.ok(!sitemap.html.includes(nextPath));
  }

  assert.equal((await f.publish(edit)).publicPath, nextPath);
  const redirect = await f.app.inject(ruPath);
  assert.equal(redirect.statusCode, 301);
  assert.equal(redirect.headers.location, nextPath);
  assert.equal((await f.render(nextPath, 'cms/page')).props?.entry?.title, edit.title);
  await checkBuiltIns();
  assert.deepEqual((await f.render(enPath, 'cms/page')).props?.translations?.map(link => link.href), [nextPath, enPath]);
});

test('CMS public routes and previews share the application settings store', postgresOnly, async (t) => {
  const reads: string[] = [];
  const settingsStore = new class extends MemorySettingsStore {
    override async getMany(keys: readonly string[], locale: string) {
      if (keys.includes('site.name')) reads.push(locale);
      return super.getMany(keys, locale);
    }
  }();
  const cms = createCmsModule({ contact: { enabled: true, consent: {
    ru: { text: 'Согласие на обработку данных', privacyUrl: '/privacy' },
    en: { text: 'Consent to data processing', privacyUrl: '/en/privacy' },
  } } });
  const f = await setup(t, {
    cms, settingsStore, extraRoles: ['admin'], supports: () => true,
    requestTokenSecret: randomBytes(32).toString('hex'),
  });
  const admin = await f.login('admin');
  const save = async (locale: 'ru' | 'en', payload: SiteSettings) => {
    const url = `/api/cms/site/${locale}`;
    const response = await f.app.inject({ method: 'PUT', url, headers: admin, payload });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json(), payload);
  };
  const values = (name: string): SiteSettings['values'] => ({
    'site.name': name, 'site.tagline': `${name} tagline`,
    'site.description': `${name} description`, 'site.contactEmail': 'contact@example.test',
  });
  const entryLink = (id: string, label: string, entryId: number): MenuItem =>
    ({ id, label, target: { kind: 'entry', entryId } });
  const category = await f.write<Term>('POST', '/terms', {
    taxonomy: 'category', locale: 'en', name: 'Updates', slug: 'updates',
  });
  await f.publish(await f.post({ locale: 'en', slug: 'settings-post', title: 'Settings post', termIds: [category.id] }));
  const target = await f.publish(await f.post({ type: 'page', locale: 'en', slug: 'menu-page', title: 'Menu page' }));
  const working = await f.write<Entry>('PATCH', `/entries/${target.id}`, {
    expectedUpdatedAt: target.updatedAt, slug: 'working-menu-page',
  });
  const draft = await f.post({ type: 'page', locale: 'en', slug: 'draft-menu-page', title: 'Draft menu page' });
  const staticLink = { id: 'help', label: 'Help', target: { kind: 'url', href: '/en/help' } } as const;
  const en: SiteSettings = {
    values: values('English settings'),
    menus: {
      header: [
        entryLink('primary', 'Menu page', target.id),
        staticLink,
        entryLink('draft', 'Draft menu page', draft.id),
        entryLink('repeat', 'Menu page again', target.id),
      ],
      footer: [entryLink('footer', 'Menu page footer', target.id)],
    },
  };
  const ru = { values: values('Russian settings'), menus: { header: [], footer: [] } } satisfies SiteSettings;
  await f.client`INSERT INTO settings (key, locale, value)
    VALUES ('site.name', 'en', ${f.client.json('PostgreSQL settings')})`;
  await save('ru', ru);
  await save('en', en);

  const help = { label: 'Help', href: '/en/help' };
  const resolved = {
    header: [{ label: 'Menu page', href: '/en/menu-page' }, help, { label: 'Menu page again', href: '/en/menu-page' }],
    footer: [{ label: 'Menu page footer', href: '/en/menu-page' }],
  };
  const checkSite = (props: TemplateProps | undefined, locale: string, settings: SiteSettings['values'],
    menus: TemplateProps['menus'], path: string) => {
    assert.ok(props, path);
    assert.equal(props.locale, locale, path);
    assert.deepEqual(props.settings, settings, path);
    assert.deepEqual(props.menus, menus, path);
  };

  const postPath = '/en/blog/settings-post';
  reads.length = 0;
  const first = await f.render(postPath, 'cms/post');
  checkSite(first.props, 'en', en.values, resolved, postPath);
  assert.match(first.html, /<html lang="en">/);
  assert.match(first.html, /<main>English settings<\/main>/);
  assert.deepEqual(reads, ['en']);

  const cached = await f.render(postPath);
  assert.equal(cached.props, undefined);
  assert.equal(cached.html, first.html);
  assert.deepEqual(reads, ['en']);

  for (const [path, template, status] of [
    ['/en/menu-page', 'cms/page', 200],
    ['/en/blog', 'cms/archive', 200],
    ['/en/search?q=settings', 'cms/search', 200],
    ['/en/category/updates', 'cms/taxonomy', 200],
    ['/en/contact', 'cms/contact', 200],
    ['/en/draft-menu-page', 'cms/404', 404],
  ] as const) {
    const { props, html } = await f.render(path, template, status);
    checkSite(props, 'en', en.values, resolved, path);
    assert.match(html, /<html lang="en">/, path);
  }
  const unknownLocale = await f.render('/zz/draft-menu-page', 'cms/404', 404);
  checkSite(unknownLocale.props, 'ru', ru.values, ru.menus, '/zz/draft-menu-page');
  assert.match(unknownLocale.html, /<html lang="ru">/);

  const previewPath = `/preview/cms/${draft.id}`;
  const preview = await f.app.inject({ url: previewPath, headers: f.editor });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.equal(preview.headers['cache-control'], 'private, no-store');
  assert.match(preview.body, /<html lang="en">/);
  const draftView = f.renders.at(-1)?.props;
  checkSite(draftView, 'en', en.values, resolved, previewPath);
  assert.equal(draftView?.entry?.title, draft.title);
  assert.equal(draftView?.entry?.status, 'draft');

  const canvasPath = `/entries/${draft.id}/preview`;
  const canvas = await f.call('POST', canvasPath, { title: 'Canvas title', document: { schemaVersion: 1, roots: [] } });
  assert.equal(canvas.statusCode, 200, canvas.body);
  assert.match(canvas.json<{ html: string }>().html, /<html lang="en">/);
  const canvasView = f.renders.at(-1)?.props;
  checkSite(canvasView, 'en', en.values, resolved, canvasPath);
  assert.equal(canvasView?.canvasPreview, true);
  assert.equal(canvasView?.entry?.title, 'Canvas title');

  const revised = { ...en, values: values('Updated settings'), menus: { ...en.menus, header: [...en.menus.header].reverse() } };
  const revisedMenus = { ...resolved, header: [...resolved.header].reverse() };
  await save('en', revised);
  const updated = await f.render(postPath, 'cms/post');
  checkSite(updated.props, 'en', revised.values, revisedMenus, postPath);
  assert.match(updated.html, /<main>Updated settings<\/main>/);
  assert.equal((await f.render(postPath)).props, undefined);
  await f.render('/en/menu-page', 'cms/page');

  await f.write<Entry>('POST', `/entries/${target.id}/unpublish`, { expectedUpdatedAt: working.updatedAt }, 200);
  const unpublished = await f.render(postPath, 'cms/post');
  checkSite(unpublished.props, 'en', revised.values, { header: [help], footer: [] }, postPath);
  const gone = await f.render('/en/menu-page', 'cms/404', 404);
  checkSite(gone.props, 'en', revised.values, { header: [help], footer: [] }, '/en/menu-page');
});

test('public sitemap and RSS reflect published snapshots through translation, republish, unpublish and delete', postgresOnly, async (t) => {
  const f = await setup(t);
  const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
  const linkNamespace = 'http://www.w3.org/1999/xhtml';
  const readXml = async (path: string, type: string) => {
    const response = await f.app.inject({ url: path, headers: { host: 'different.example.test' } });
    assert.equal(response.statusCode, 200, `${path}: ${response.body}`);
    assert.equal(response.headers['cache-control'], 'no-store', path);
    assert.equal(response.headers['content-type'], `${type}; charset=utf-8`, path);
    assert.ok(response.body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), path);
    const xml = new DOMParser({ onError: (_level, message) => assert.fail(`${path}: ${message}`) })
      .parseFromString(response.body, 'application/xml');
    return { body: response.body, xml };
  };
  const content = (node: Document | Element, tag: string) =>
    node.getElementsByTagName(tag).item(0)?.textContent;
  const sitemap = async (locale: string) => {
    const { xml, body } = await readXml(`/sitemap-${locale}.xml`, 'application/xml');
    assert.equal(xml.documentElement?.localName, 'urlset');
    assert.equal(xml.documentElement?.namespaceURI, sitemapNamespace);
    const items = Array.from(xml.getElementsByTagNameNS(sitemapNamespace, 'url'), (node) => ({
      loc: content(node, 'loc'),
      lastmod: content(node, 'lastmod'),
      alternates: Array.from(node.getElementsByTagNameNS(linkNamespace, 'link'), (link) => {
        assert.equal(link.getAttribute('rel'), 'alternate');
        return [link.getAttribute('hreflang'), link.getAttribute('href')];
      }),
    }));
    return { body, items };
  };
  const rss = async (locale: string) => {
    const prefix = locale === 'ru' ? '' : `/${locale}`;
    const { xml, body } = await readXml(`${prefix}/rss.xml`, 'application/rss+xml');
    assert.equal(xml.documentElement?.localName, 'rss');
    assert.equal(xml.documentElement?.getAttribute('version'), '2.0');
    assert.equal(content(xml, 'language'), locale);
    assert.equal(content(xml, 'link'), `${origin}${prefix}/blog`);
    const items = Array.from(xml.getElementsByTagName('item'), (node) => ({
      title: content(node, 'title'), link: content(node, 'link'),
      guid: content(node, 'guid'), pubDate: content(node, 'pubDate'),
      description: content(node, 'description'),
    }));
    return { body, items };
  };
  const readFeeds = () => Promise.all([sitemap('ru'), sitemap('en'), rss('ru'), rss('en')]);
  const { xml: index, body: indexBody } = await readXml('/sitemap.xml', 'application/xml');
  assert.equal(index.documentElement?.localName, 'sitemapindex');
  assert.equal(index.documentElement?.namespaceURI, sitemapNamespace);
  assert.deepEqual(Array.from(index.getElementsByTagName('loc'), ({ textContent }) => textContent), [
    `${origin}/sitemap-ru.xml`, `${origin}/sitemap-en.xml`,
  ]);
  for (const url of ['/sitemap-ru-2.xml', '/sitemap-en-1.xml', '/sitemap-en-x.xml', '/sitemap-de.xml']) {
    assert.equal((await f.app.inject(url)).statusCode, 404, url);
  }

  const title = 'Новости & <детали>';
  const excerpt = 'Кратко: "да" & \'нет\'';
  const ru = await f.post({ slug: 'seo-original', title, data: { excerpt } });
  const en = await f.write<Entry>('POST', `/entries/${ru.id}/translations`, { locale: 'en', slug: 'seo-english' });
  for (const { items } of await readFeeds()) assert.deepEqual(items, []);

  const ruPublished = await f.publish(ru);
  const ruUrl = `${origin}/blog/seo-original`;
  const enUrl = `${origin}/en/blog/seo-english`;
  const ruItem = { loc: ruUrl, lastmod: ruPublished.updatedAt, alternates: [['ru', ruUrl]] };
  const ruRssItem = {
    title, description: excerpt, link: ruUrl,
    guid: `urn:zveno:entry:${ru.id}`, pubDate: new Date(ruPublished.updatedAt).toUTCString(),
  };
  const [ruSitemap, enDraftSitemap, ruRss, enDraftRss] = await readFeeds();
  assert.deepEqual(ruSitemap.items, [ruItem]);
  assert.deepEqual(ruRss.items, [ruRssItem]);
  assert.match(ruRss.body, /<title>Новости &amp; &lt;детали&gt;<\/title>/);
  assert.deepEqual(enDraftSitemap.items, []);
  assert.deepEqual(enDraftRss.items, []);

  const enPublished = await f.publish(await f.write<Entry>('PATCH', `/entries/${en.id}`, {
    expectedUpdatedAt: en.updatedAt, title: 'English release', data: { excerpt: 'English summary' },
  }));
  const withTranslation = await readFeeds();
  const alternates = [['ru', ruUrl], ['en', enUrl]];
  assert.deepEqual(withTranslation.map(({ items }) => items), [
    [{ ...ruItem, alternates }],
    [{ loc: enUrl, lastmod: enPublished.updatedAt, alternates }],
    [ruRssItem],
    [{
      title: 'English release', description: 'English summary', link: enUrl,
      guid: `urn:zveno:entry:${en.id}`, pubDate: new Date(enPublished.updatedAt).toUTCString(),
    }],
  ]);

  const ruEdit = await f.write<Entry>('PATCH', `/entries/${ru.id}`, {
    expectedUpdatedAt: ruPublished.updatedAt, slug: 'seo-revised', title: 'Новый заголовок', data: { excerpt: 'Новый анонс' },
  });
  const enEdit = await f.write<Entry>('PATCH', `/entries/${en.id}`, {
    expectedUpdatedAt: enPublished.updatedAt, slug: 'seo-english-revised', seo: { noindex: true },
  });
  assert.deepEqual((await readFeeds()).map(({ body }) => body), withTranslation.map(({ body }) => body));

  const ruRepublished = await f.publish(ruEdit);
  const enRepublished = await f.publish(enEdit);
  assert.notEqual(ruRepublished.updatedAt, ruPublished.updatedAt);
  const revisedUrl = `${origin}/blog/seo-revised`;
  const revisedSitemapItem = {
    loc: revisedUrl, lastmod: ruRepublished.updatedAt, alternates: [['ru', revisedUrl]],
  };
  const revisedRssItem = { ...ruRssItem, link: revisedUrl, title: 'Новый заголовок', description: 'Новый анонс' };
  assert.deepEqual((await readFeeds()).map(({ items }) => items), [[revisedSitemapItem], [], [revisedRssItem], []]);

  const enIndexed = await f.publish(await f.write<Entry>('PATCH', `/entries/${en.id}`, {
    expectedUpdatedAt: enRepublished.updatedAt, seo: { noindex: false },
  }));
  const revisedEnUrl = `${origin}/en/blog/seo-english-revised`;
  const revisedAlternates = [['ru', revisedUrl], ['en', revisedEnUrl]];
  const revisedEnSitemapItem = { loc: revisedEnUrl, lastmod: enIndexed.updatedAt, alternates: revisedAlternates };
  const revisedEnRssItem = { ...withTranslation[3].items[0], link: revisedEnUrl };
  assert.deepEqual((await readFeeds()).map(({ items }) => items), [
    [{ ...revisedSitemapItem, alternates: revisedAlternates }], [revisedEnSitemapItem], [revisedRssItem], [revisedEnRssItem],
  ]);

  await f.write<Entry>('POST', `/entries/${ru.id}/unpublish`, { expectedUpdatedAt: ruRepublished.updatedAt }, 200);
  assert.deepEqual((await readFeeds()).map(({ items }) => items), [
    [], [{ ...revisedEnSitemapItem, alternates: [['en', revisedEnUrl]] }], [], [revisedEnRssItem],
  ]);
  const deleted = await f.call('DELETE', `/entries/${en.id}`);
  assert.equal(deleted.statusCode, 204, deleted.body);
  for (const { items } of await readFeeds()) assert.deepEqual(items, []);
  assert.equal((await readXml('/sitemap.xml', 'application/xml')).body, indexBody);
});

test('archive and adjacent posts use published snapshots, PostgreSQL date precision, nulls and id ties', postgresOnly, async (t) => {
  const f = await setup(t);
  const blocks = [{ type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Published body' }] },
  ] } } }];
  const post = async (slug: string) => f.publish(await f.post({ slug, title: slug.toUpperCase(), blocks, data: { excerpt: slug } }));
  await post('later');
  await post('first');
  const second = await post('second');
  await post('undated-a');
  await post('undated-b');
  await f.publish(await f.post({ type: 'page', slug: 'other-page', title: 'Page' }));
  await f.write<Entry>('PATCH', `/entries/${second.id}`, {
    expectedUpdatedAt: second.updatedAt, slug: 'draft', title: 'Draft title', blocks: [], data: { excerpt: 'Draft excerpt' },
  });
  const en = await f.write<Entry>('POST', `/entries/${second.id}/translations`, { locale: 'en', slug: 'translated' });
  await f.publish(await f.write<Entry>('PATCH', `/entries/${en.id}`, {
    expectedUpdatedAt: en.updatedAt, seo: { noindex: true },
  }));
  await f.post({ slug: 'unpublished', title: 'Unpublished' });
  await f.client`UPDATE entries SET published_at = CASE
    WHEN published_slug IN ('undated-a', 'undated-b') THEN NULL
    WHEN published_slug = 'later' THEN '2026-01-01 00:00:00.000002+00'::timestamptz
    ELSE '2026-01-01 00:00:00.000001+00'::timestamptz END`;

  const order = ['undated-b', 'undated-a', 'later', 'second', 'first'];
  const legacyView = (await f.render('/blog', 'cms/archive')).props;
  assert.equal(legacyView?.archive, undefined);
  const archive = legacyView?.entries;
  assert.deepEqual(archive?.map(({ slug }) => slug), order);
  assert.deepEqual(archive?.[3].data, { excerpt: 'second', availableLocales: ['RU', 'EN'] });
  assert.deepEqual(archive?.[3].blocks, second.blocks);
  assert.deepEqual(archive?.[3].termIds, second.termIds);
  assert.deepEqual((await f.render('/blog?page=2', 'cms/archive')).props?.entries, archive);
  assert.equal((await f.app.inject('/blog/draft')).statusCode, 404);
  for (const [index, slug] of order.entries()) {
    const { props } = await f.render(`/blog/${slug}`, 'cms/post');
    const link = (name?: string) => name ? { title: name.toUpperCase(), href: `/blog/${name}` } : undefined;
    assert.equal(props?.entry?.title, slug.toUpperCase());
    assert.deepEqual(props?.navigation, { previous: link(order[index + 1]), next: link(order[index - 1]) });
    if (slug === 'second') {
      assert.equal(props?.translations?.find(({ locale }) => locale === 'en')?.href, '/en/blog/translated');
      assert.deepEqual(props?.seo?.alternates?.map(({ locale }) => locale), ['ru']);
    }
  }
});

test('paged CMS archive uses localized published cards and keeps the first page cached independently', postgresOnly, async (t) => {
  const f = await setup(t, { archiveMode: 'paged' });
  const empty = (await f.render('/blog', 'cms/archive')).props?.archive;
  assert.ok(empty, 'A paged theme receives archive props on an empty first page');
  assert.deepEqual(empty.items, []);
  assert.deepEqual(empty.pagination, { page: 1, perPage: 20, total: 0, pages: 1 });
  assert.equal((await f.app.inject('/blog?page=2')).statusCode, 404);

  const blocks = [{ type: 'rich-text', version: 1, props: { doc: { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Published body' }] },
  ] } } }];
  const slugs = Array.from({ length: 22 }, (_, index) => `archive-post-${index + 1}`);
  const posts: Entry[] = [];
  for (const slug of slugs) {
    posts.push(await f.publish(await f.post({ slug, title: slug.toUpperCase(), data: { excerpt: slug }, blocks })));
  }
  const oldest = posts[0];
  await f.write<Entry>('PATCH', `/entries/${oldest.id}`, {
    expectedUpdatedAt: oldest.updatedAt, slug: 'working-copy', title: 'Working copy', data: { excerpt: 'Working excerpt' },
  });
  const publishedTranslation = await f.write<Entry>('POST', `/entries/${oldest.id}/translations`, {
    locale: 'en', slug: 'translated-archive-post',
  });
  await f.publish(publishedTranslation);
  await f.write<Entry>('POST', `/entries/${posts[1].id}/translations`, {
    locale: 'en', slug: 'draft-translation',
  });
  await f.publish(await f.post({ type: 'page', slug: 'archive-unrelated-page', title: 'Page' }));
  await f.post({ slug: 'unpublished-archive-post', title: 'Unpublished' });
  await f.client`UPDATE entries SET published_at = '2000-01-01 00:00:00+00' WHERE status = 'published'`;

  const order = [...slugs].reverse();
  const first = await f.render('/blog', 'cms/archive');
  const firstArchive = first.props?.archive;
  assert.ok(firstArchive);
  assert.equal(first.props?.entries, undefined);
  assert.deepEqual(firstArchive.items.map(({ slug }) => slug), order.slice(0, 20));
  assert.deepEqual(firstArchive.pagination, { page: 1, perPage: 20, total: 22, pages: 2, next: '/blog?page=2' });
  assert.ok(first.html.includes(`rel="canonical" href="${origin}/blog"`));

  const explicitFirst = await f.render('/blog?page=1', 'cms/archive');
  assert.deepEqual(explicitFirst.props?.archive, firstArchive);
  assert.ok(explicitFirst.html.includes(`rel="canonical" href="${origin}/blog"`));

  const second = await f.render('/blog?page=2', 'cms/archive');
  const secondArchive = second.props?.archive;
  assert.ok(secondArchive);
  assert.deepEqual(secondArchive.items.map(({ slug, title, data }) => ({ slug, title, data })), [
    { slug: slugs[1], title: slugs[1].toUpperCase(), data: { excerpt: slugs[1], availableLocales: ['RU'] } },
    { slug: slugs[0], title: slugs[0].toUpperCase(), data: { excerpt: slugs[0], availableLocales: ['RU', 'EN'] } },
  ]);
  assert.ok([...firstArchive.items, ...secondArchive.items].every(item => !('blocks' in item)));
  assert.deepEqual(secondArchive.pagination, { page: 2, perPage: 20, total: 22, pages: 2, previous: '/blog' });
  assert.ok(second.html.includes(`rel="canonical" href="${origin}/blog?page=2"`));
  assert.doesNotMatch(second.html, /different\.example\.test/);
  assert.notEqual(second.html, first.html);

  for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=01', 'page=abc', 'page=',
    'page=9007199254740992', 'page=1&page=2', 'page=1&page=1', 'page=3']) {
    const response = await f.app.inject(`/blog?${query}`);
    assert.equal(response.statusCode, 404, query);
  }

  const en = await f.render('/en/blog', 'cms/archive');
  assert.equal(en.props?.locale, 'en');
  assert.deepEqual(en.props?.archive?.items.map(({ slug, data }) => ({ slug, locales: data.availableLocales })),
    [{ slug: 'translated-archive-post', locales: ['RU', 'EN'] }]);
  assert.deepEqual(en.props?.archive?.pagination, { page: 1, perPage: 20, total: 1, pages: 1 });
  assert.ok(en.html.includes(`rel="canonical" href="${origin}/en/blog"`));
  assert.equal((await f.app.inject('/en/blog?page=2')).statusCode, 404);

  const cached = await f.render('/blog');
  assert.equal(cached.props, undefined);
  assert.equal(cached.html, first.html);

  const newPost = await f.publish(await f.post({ slug: 'new-archive-post', title: 'New post' }));
  const afterPublish = await f.render('/blog', 'cms/archive');
  assert.equal(afterPublish.props?.archive?.items[0].id, newPost.id);
  assert.equal(afterPublish.props?.archive?.pagination.total, 23);
  assert.notEqual(afterPublish.html, cached.html);
});

test('restore rejects stale tokens and restores versioned terms and SEO in the working entry', postgresOnly, async (t) => {
  const f = await setup(t);
  const original = await f.write<Term>('POST', '/terms', { taxonomy: 'tag', locale: 'ru', name: 'Original', slug: 'original' });
  const replacement = await f.write<Term>('POST', '/terms', { taxonomy: 'tag', locale: 'ru', name: 'Replacement', slug: 'replacement' });
  const post = await f.post({
    slug: 'versioned', title: 'Original title', termIds: [original.id], seo: { title: 'Original SEO', noindex: true },
  });
  const published = await f.publish(post);
  const path = `/entries/${post.id}`;
  const saved = await f.write<Entry>('PATCH', path, {
    expectedUpdatedAt: published.updatedAt, title: 'Draft title', termIds: [replacement.id], seo: { title: 'Draft SEO', noindex: false },
  });
  const publicPost = await f.render('/blog/versioned', 'cms/post');
  assert.ok(publicPost.html.includes('<title>Original SEO</title>'));
  assert.ok(publicPost.html.includes('content="noindex, follow"'));
  assert.doesNotMatch(publicPost.html, /Draft SEO/);
  assert.ok((await f.render('/tag/original')).html.includes('href="/blog/versioned"'));
  assert.doesNotMatch((await f.render('/tag/replacement')).html, /href="\/blog\/versioned"/);

  const revisions = await f.call('GET', `${path}/revisions`);
  assert.equal(revisions.statusCode, 200, revisions.body);
  const items = revisions.json<{ items: Revision[] }>().items;
  assert.deepEqual(items.map(({ action }) => action), ['update', 'publish', 'create']);
  const revision = items[1];
  const detail = await f.call('GET', `${path}/revisions/${revision.id}`);
  assert.equal(detail.statusCode, 200, detail.body);
  assert.deepEqual(detail.json<RevisionDetail>().snapshot.termIds, [original.id]);
  const restorePath = `${path}/revisions/${revision.id}/restore`;
  const stale = await f.call('POST', restorePath, { expectedUpdatedAt: published.updatedAt });
  assert.equal(stale.statusCode, 409, stale.body);
  const restored = await f.write<Entry>('POST', restorePath, { expectedUpdatedAt: saved.updatedAt }, 200);
  assert.equal(restored.title, published.title);
  assert.deepEqual(restored.termIds, published.termIds);
  assert.deepEqual(restored.seo, published.seo);
  const updatedHistory = await f.call('GET', `${path}/revisions`);
  assert.equal(updatedHistory.statusCode, 200, updatedHistory.body);
  assert.deepEqual(updatedHistory.json<{ items: Revision[] }>().items.map(({ action }) => action), ['restore', 'update', 'publish', 'create']);
  assert.equal((await f.app.inject('/blog/versioned')).body, publicPost.html);
});

test('CMS migration and redirect logs share the HTTP request ID on real routes', postgresOnly, async (t) => {
  const lines: string[] = [];
  const cms = createCmsModule({ blocks: [defineBlock({
    name: 'legacy-block', version: 4, label: 'Legacy', fields: [],
    migrations: { 1: props => props, 2: props => props, 3: () => { throw new Error('PRIVATE_MIGRATION'); } },
  })] });
  const f = await setup(t, { legacy: true, cms, logger: { stream: { write: line => { lines.push(line); } } } });
  assert.ok(f.legacyId);
  await f.client`INSERT INTO redirects (from_path, to_path, entry_id) VALUES ('/private-source', '/private-target', ${f.legacyId})`;
  lines.length = 0;
  assert.equal((await f.app.inject('/old-page')).statusCode, 500);
  assert.equal((await f.call('GET', `/entries/${f.legacyId}`)).statusCode, 500);
  assert.equal((await f.app.inject('/private-source')).statusCode, 404);
  assert.doesNotMatch(lines.join(''), /PRIVATE_MIGRATION|private-source|private-target|old-page/);
  const records = lines.map(line => JSON.parse(line));
  const ids = (event: string) => records.filter(item => item.event === event).map(item => item.requestId);
  const completed = ids('request_completed');
  assert.equal(new Set(completed).size, 3);
  assert.deepEqual(ids('block_migration_failed'), completed.slice(0, 2));
  assert.deepEqual(ids('cms_redirect_rejected'), completed.slice(2));
});

test('migrations preserve a published page and subsequent edits retain its unknown block', postgresOnly, async (t) => {
  const f = await setup(t, { legacy: true });
  assert.ok(f.legacyId);
  const path = `/entries/${f.legacyId}`;
  const prior = await f.call('GET', path);
  assert.equal(prior.statusCode, 200, prior.body);
  const page = prior.json<Entry>();
  assert.equal(page.title, 'Legacy page');
  assert.equal(page.status, 'published');
  assert.deepEqual(page.data, { subtitle: 'Original subtitle' });
  assert.deepEqual(page.blocks, legacyBlocks);
  const history = await f.call('GET', `${path}/revisions`);
  assert.equal(history.statusCode, 200, history.body);
  const [backfill] = history.json<{ items: Revision[] }>().items;
  assert.equal(backfill.action, 'backfill');
  const detail = await f.call('GET', `${path}/revisions/${backfill.id}`);
  assert.equal(detail.statusCode, 200, detail.body);
  assert.deepEqual(detail.json<RevisionDetail>().snapshot.blocks, legacyBlocks);
  assert.equal((await f.render('/old-page', 'cms/page')).props?.entry?.title, 'Legacy page');

  const saved = await f.write<Entry>('PATCH', path, {
    expectedUpdatedAt: page.updatedAt, title: 'Updated legacy page', blocks: page.blocks,
  });
  const [row] = await f.client`SELECT blocks FROM entries WHERE id = ${page.id}`;
  assert.deepEqual(row.blocks, legacyBlocks);
  assert.equal((await f.render('/old-page', 'cms/page')).props?.entry?.title, 'Legacy page');
  await f.publish(saved);
  assert.equal((await f.render('/old-page', 'cms/page')).props?.entry?.title, 'Updated legacy page');
});
