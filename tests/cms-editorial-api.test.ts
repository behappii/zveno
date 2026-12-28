import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlockRegistry } from '../modules/cms/src/blocks/registry.ts';
import { contentTypes } from '../modules/cms/src/config.ts';
import { createEntryOperations } from '../modules/cms/src/entries/service.ts';
import { MemoryEntryStore } from '../modules/cms/src/entries/store.ts';
import { createEditorialCommands } from '../modules/cms/src/entry-commands.ts';
import { snapshotOf } from '../modules/cms/src/revisions/types.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { createTestApp, origin } from './helpers/app.ts';
import { png } from './helpers/images.ts';
import { multipart } from './helpers/multipart.ts';

type Version = { id: number; updatedAt: string };

for (const scenario of ['imageMediaId', 'mediaId', 'duplicate', 'translation'] as const) {
  test(`new references require available media in ${scenario}`, async () => {
    let available = true;
    const actor = { id: 1, role: 'editor' } as const;
    const { service, commands } = createEntryOperations({
      store: new MemoryEntryStore(), blocks: createBlockRegistry([]),
      types: [...contentTypes, { name: 'product', label: 'Product', fields: [
        { name: 'imageMediaId', type: 'number', label: 'Photo' },
        { name: 'mediaId', type: 'number', label: 'File' },
      ] }],
      locales: ['ru', 'en'], defaultLocale: 'ru',
      media: { async exists(ids) { return new Set(available ? ids : []); } },
    });
    const base = { type: 'product', locale: 'ru', slug: 'product', title: 'Product', data: {} };
    const block = { type: 'future', version: 7, props: { nested: [{ mediaId: 7 }] } };
    const entry = await service.create(actor, { ...base, blocks: [block] });
    available = false;
    const saved = await service.update(actor, entry.id, {
      expectedUpdatedAt: entry.updatedAt.toISOString(), title: 'Changed', blocks: [block],
    });
    const expectedUpdatedAt = saved.updatedAt.toISOString();
    if (scenario === 'translation') {
      await assert.rejects(createEditorialCommands(commands).translate(actor, entry.id, {
        locale: 'en', slug: 'copy',
      }), { status: 400 });
    } else if (scenario === 'duplicate') {
      await assert.rejects(service.update(actor, entry.id, { expectedUpdatedAt, blocks: [block, block] }), { status: 400 });
    } else {
      await assert.rejects(service.update(actor, entry.id, { expectedUpdatedAt, data: { [scenario]: 8 } }), { status: 400 });
    }
  });
}

async function setup(t: test.TestContext, locales = ['ru', 'en']) {
  const cms = createCmsModule({ entryStore: new MemoryEntryStore() });
  const context = await createTestApp({ locales, modules: [{ ...cms, public: undefined }] });
  t.after(() => context.app.close());
  const editor = await context.login('editor@zveno.local');
  const author = await context.login('author@zveno.local');
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = editor.headers) =>
    context.app.inject({ method, url: `/api/cms${path}`, headers, ...(payload ? { payload } : {}) });
  async function create(slug: string, extra = {}, headers = editor.headers) {
    const response = await call('POST', '/entries', {
      type: 'post', locale: 'ru', slug, title: 'Публикация', data: { excerpt: 'Анонс' }, ...extra,
    }, headers);
    assert.equal(response.statusCode, 201, response.body);
    return response.json();
  }
  async function mutate(entry: Version, action: 'update' | 'publish', extra = {}) {
    const path = `/entries/${entry.id}${action === 'update' ? '' : '/publish'}`;
    const response = await call(action === 'update' ? 'PATCH' : 'POST', path, { ...extra, expectedUpdatedAt: entry.updatedAt });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }
  async function history(id: number) {
    const response = await call('GET', `/entries/${id}/revisions`);
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }
  return { ...context, editor, author, call, create, mutate, history };
}

test('translation requires ownership and creates one localized draft with the original content and SEO', async (t) => {
  const { call, create, mutate, history, author } = await setup(t, ['ru', 'fr']);
  const entry = await create('original', {
    blocks: [{ type: 'hero', version: 37, props: { future: ['заголовок'] } }],
    seo: { title: 'Поиск', noindex: true },
  }, author.headers);
  const source = await mutate(entry, 'publish');
  const foreign = await create('foreign');
  const translate = (id: number, locale = 'fr', slug = 'traduction') =>
    call('POST', `/entries/${id}/translations`, { locale, slug }, author.headers);
  assert.equal((await translate(foreign.id)).statusCode, 403);
  assert.equal((await translate(entry.id, 'en')).statusCode, 400);
  assert.equal((await translate(entry.id, 'fr', 'bad/address')).statusCode, 400);
  const created = await translate(entry.id);
  assert.equal(created.statusCode, 201, created.body);
  const translation = created.json();
  for (const key of ['translationGroup', 'title', 'data', 'blocks', 'seo']) {
    assert.deepEqual(translation[key], source[key], key);
  }
  assert.equal(translation.publicPath, '/fr/blog/traduction');
  assert.equal(translation.status, 'draft');
  assert.equal(translation.authorId, author.user.id);
  assert.equal(translation.publishedAt, null);
  assert.equal(translation.publishedRevisionId, null);
  assert.deepEqual(translation.translations.map(({ locale }: { locale: string }) => locale).sort(), ['fr', 'ru']);
  const duplicate = await translate(entry.id, 'fr', 'autre');
  assert.equal(duplicate.statusCode, 409);
  assert.ok(duplicate.json().error.fields.locale);
  assert.equal((await history(translation.id)).items[0].action, 'translate');
  assert.equal((await history(entry.id)).total, 2);
});

test('restoring an earlier revision changes the draft and keeps the published snapshot and ownership', async (t) => {
  const { call, create, mutate, history, author, editor } = await setup(t);
  const original = await create('first', { seo: { noindex: true } }, author.headers);
  const revision = (await history(original.id)).items[0];
  const path = `/entries/${original.id}/revisions/${revision.id}`;
  const first = (await call('GET', path)).json();
  const edited = await mutate(original, 'update', { title: 'Редакция', slug: 'published', seo: { noindex: false } });
  const published = await mutate(edited, 'publish');
  assert.equal(published.hasUnpublishedChanges, false);
  const response = await call('POST', `${path}/restore`, { expectedUpdatedAt: published.updatedAt });
  assert.equal(response.statusCode, 200, response.body);
  const restored = response.json();
  assert.equal(restored.title, original.title);
  assert.equal(restored.slug, 'first');
  assert.deepEqual(restored.seo, original.seo);
  assert.equal(restored.hasUnpublishedChanges, true);
  assert.equal(restored.publicPath, '/blog/published');
  for (const key of ['authorId', 'publishedRevisionId', 'publishedAt', 'status']) assert.equal(restored[key], published[key]);
  const { items } = await history(original.id);
  assert.deepEqual(items.map(({ action }: { action: string }) => action), ['restore', 'publish', 'update', 'create']);
  assert.equal(items[0].authorId, editor.user.id);
  assert.deepEqual((await call('GET', path)).json(), first);
});

test('authors can read and restore only the history of their own current drafts', async (t) => {
  const { call, create, mutate, history, author } = await setup(t);
  const own = await create('own', { type: 'page', data: {} }, author.headers);
  const edited = await mutate(own, 'update', { title: 'Обновление' });
  const path = `/entries/${own.id}/revisions`;
  const page = await call('GET', `${path}?page=2&perPage=1`, undefined, author.headers);
  assert.equal(page.statusCode, 200, page.body);
  const { items, total } = page.json();
  assert.equal(total, 2);
  assert.equal(items.length, 1);
  assert.equal(items[0].action, 'create');
  assert.ok(!('snapshot' in items[0]));
  assert.equal((await call('GET', `${path}?page=0`)).statusCode, 400);
  assert.equal((await call('GET', `${path}?page=${Number.MAX_SAFE_INTEGER}&perPage=100`)).statusCode, 400);
  assert.equal((await call('GET', path, undefined, { origin })).statusCode, 401);
  assert.equal((await call('POST', `${path}/${items[0].id}/restore`, { expectedUpdatedAt: edited.updatedAt }, {
    origin, cookie: author.headers.cookie,
  })).statusCode, 403);
  const response = await call('POST', `${path}/${items[0].id}/restore`, { expectedUpdatedAt: edited.updatedAt }, author.headers);
  assert.equal(response.statusCode, 200, response.body);
  const published = await mutate(response.json(), 'publish');
  const foreign = await create('foreign');
  for (const entry of [published, foreign]) {
    const list = `/entries/${entry.id}/revisions`;
    const detail = `${list}/${(await history(entry.id)).items[0].id}`;
    assert.equal((await call('GET', list, undefined, author.headers)).statusCode, 403);
    assert.equal((await call('GET', detail, undefined, author.headers)).statusCode, 403);
    assert.equal((await call('POST', `${detail}/restore`, { expectedUpdatedAt: entry.updatedAt }, author.headers)).statusCode, 403);
  }
});

test('a stale token or a revision from another entry cannot overwrite newer content', async (t) => {
  const { call, create, mutate, history } = await setup(t);
  const entry = await create('source');
  const other = await create('other');
  const newer = await mutate(entry, 'update', { title: 'Сохранить' });
  const before = await history(entry.id);
  const path = `/entries/${entry.id}/revisions`;
  const own = `${path}/${before.items[1].id}/restore`;
  assert.equal((await call('POST', own, {})).statusCode, 400);
  const stale = await call('POST', own, { expectedUpdatedAt: entry.updatedAt });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().error.code, 'edit_conflict');
  const foreign = `${path}/${(await history(other.id)).items[0].id}`;
  assert.equal((await call('GET', foreign)).statusCode, 404);
  assert.equal((await call('POST', `${foreign}/restore`, { expectedUpdatedAt: newer.updatedAt })).statusCode, 404);
  assert.deepEqual((await call('GET', `/entries/${entry.id}`)).json(), newer);
  assert.deepEqual(await history(entry.id), before);
});

test('a post cover is independent of SEO and must reference a real image', async (t) => {
  const { app, call, create, editor, mutate, history } = await setup(t);
  const body = multipart([{ name: 'file', filename: 'cover.png', type: 'image/png', data: await png(8, 8) }]);
  const upload = await app.inject({
    method: 'POST', url: '/api/media', headers: { ...editor.headers, 'content-type': body.contentType }, payload: body.payload,
  });
  const [image] = upload.json().created;
  const post = await create('covered', { data: { imageMediaId: image.id } });
  assert.equal(post.data.imageMediaId, image.id);
  assert.equal(post.seo.imageMediaId, undefined);
  for (const id of [-1, 1.75, 2147483648, image.id + 1]) {
    const invalid = await call('PATCH', `/entries/${post.id}`, { expectedUpdatedAt: post.updatedAt, data: { imageMediaId: id } });
    assert.equal(invalid.statusCode, 400, invalid.body);
    assert.ok(invalid.json().error.fields['data.imageMediaId']);
  }
  await mutate(post, 'update', { data: {} });
  const first = (await history(post.id)).items[1];
  const previous = await call('GET', `/entries/${post.id}/revisions/${first.id}`);
  assert.equal(previous.json().snapshot.data.imageMediaId, image.id);
  const used = await app.inject({ method: 'DELETE', url: `/api/media/${image.id}`, headers: editor.headers });
  assert.equal(used.statusCode, 409);
});

test('revision images remain in use and missing files prevent restoration', async (t) => {
  const { app, call, create, mutate, history, mediaStore, storage, editor } = await setup(t);
  const body = multipart(await Promise.all(['image.png', 'seo.png'].map(async (filename) => ({
    name: 'file', filename, type: 'image/png', data: await png(8, 8),
  }))));
  const upload = await app.inject({
    method: 'POST', url: '/api/media', headers: { ...editor.headers, 'content-type': body.contentType }, payload: body.payload,
  });
  assert.equal(upload.statusCode, 201, upload.body);
  const [image, seo] = upload.json().created;
  const entry = await create('media', {
    blocks: [{ type: 'custom', version: 9, props: { nested: [{ mediaId: image.id }] } }],
    seo: { noindex: false, imageMediaId: seo.id },
  });
  const revision = (await history(entry.id)).items[0];
  const cleared = await mutate(entry, 'update', { blocks: [], seo: { noindex: false } });
  for (const file of [image, seo]) {
    const used = await app.inject({ method: 'DELETE', url: `/api/media/${file.id}`, headers: editor.headers });
    assert.equal(used.statusCode, 409, used.body);
    assert.equal(used.json().error.details.usage[0].href, `/admin/cms/entries/${entry.id}`);
  }
  const file = await mediaStore.findById(image.id);
  assert.ok(file);
  await storage.delete(file.key);
  const failed = await call('POST', `/entries/${entry.id}/revisions/${revision.id}/restore`, { expectedUpdatedAt: cleared.updatedAt });
  assert.equal(failed.statusCode, 422, failed.body);
  assert.ok(failed.json().error.fields.media);
  assert.equal((await history(entry.id)).total, 2);
  assert.deepEqual((await call('GET', `/entries/${entry.id}`)).json(), cleared);
});

test('invalid media IDs in unknown blocks cannot be added or restored, but legacy blocks survive edits', async () => {
  const editor = { id: 2, role: 'editor' } as const;
  const verified: number[] = [];
  const store = new MemoryEntryStore();
  const { service, commands } = createEntryOperations({
    store, types: contentTypes, blocks: createBlockRegistry([]),
    locales: ['ru'], defaultLocale: 'ru',
    media: { async exists(ids) {
      verified.push(...ids);
      return new Set(ids);
    } },
  });
  const editorial = createEditorialCommands(commands);
  for (const [index, props] of [{ mediaId: 2147483648 }, { imageMediaId: 1.75 }, { mediaId: 0 }, { mediaId: -1 }].entries()) {
    const input = {
      type: 'post', locale: 'ru', slug: `invalid-${index}`, title: 'Архив', data: {},
      blocks: [{ type: 'future', version: 7, props }],
    };
    await assert.rejects(service.create(editor, input), { status: 400 });
    const now = new Date();
    const entry = await store.insert({
      ...input, translationGroup: crypto.randomUUID(), status: 'draft', authorId: editor.id,
      publishedAt: null, createdAt: now, updatedAt: now,
    });
    const { id } = await store.insertRevision({
      entryId: entry.id, version: entry.version, snapshot: snapshotOf(entry),
      authorId: editor.id, action: 'backfill', createdAt: now,
    });
    await assert.rejects(() => editorial.restore(editor, entry.id, id, entry.updatedAt.toISOString()), { status: 422 });
    assert.equal((await editorial.revisionList(editor, entry.id)).total, 1);
    const saved = await service.update(editor, entry.id, {
      expectedUpdatedAt: entry.updatedAt.toISOString(), title: 'Новое название', blocks: input.blocks,
    });
    assert.deepEqual(saved.blocks, input.blocks);
  }
  assert.deepEqual(verified, []);
});

for (const action of ['update', 'publish'] as const) {
  test(`restore rechecks permissions and version after a concurrent ${action} during file verification`, async () => {
    const author = { id: 1, role: 'author' } as const;
    const editor = { id: 2, role: 'editor' } as const;
    let duringVerification: () => Promise<void>;
    const { service, commands } = createEntryOperations({
      store: new MemoryEntryStore(), types: contentTypes, blocks: createBlockRegistry([]),
      locales: ['ru'], defaultLocale: 'ru',
      media: { async exists(ids, options) {
        if (options?.verifyFiles) await duringVerification();
        return new Set(ids);
      } },
    });
    const editorial = createEditorialCommands(commands);
    const entry = await service.create(author, {
      type: 'post', locale: 'ru', slug: 'race', title: 'Исходник', data: {}, seo: { noindex: false, imageMediaId: 7 },
    });
    const { id } = (await editorial.revisionList(author, entry.id)).items[0];
    const expectedUpdatedAt = entry.updatedAt.toISOString();
    duringVerification = async () => {
      await service[action](editor, entry.id, { expectedUpdatedAt });
    };
    await assert.rejects(() => editorial.restore(author, entry.id, id, expectedUpdatedAt), {
      status: action === 'update' ? 409 : 403,
    });
    assert.equal((await editorial.revisionList(editor, entry.id)).total, 2);
  });
}

test('term writes require an editor and term scopes must match the site', async (t) => {
  const { call, author } = await setup(t);
  const term = { taxonomy: 'category', locale: 'ru', slug: 'news', name: 'Новости' };
  assert.equal((await call('POST', '/terms', term, { origin })).statusCode, 401);
  assert.equal((await call('POST', '/terms', term, author.headers)).statusCode, 403);
  assert.equal((await call('GET', '/terms/1', undefined, author.headers)).statusCode, 403);
  assert.equal((await call('GET', '/terms?taxonomy=tag&locale=fr', undefined, author.headers)).statusCode, 422);
  assert.equal((await call('POST', '/terms', { ...term, taxonomy: 'custom' })).statusCode, 422);
  assert.equal((await call('POST', '/terms', { ...term, slug: 'bad/address' })).statusCode, 400);
});
