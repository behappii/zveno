import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { CreateAppOptions } from '../packages/kernel/src/index.ts';
import { defineModule, type ModuleContext } from '../packages/module-kit/src/index.ts';
import type { Storage } from '../packages/kernel/src/storage/storage.ts';
import { createTestApp, origin } from './helpers/app.ts';
import { jpeg, png, svg } from './helpers/images.ts';
import { multipart } from './helpers/multipart.ts';

const dirs: string[] = [];
after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

const usedId = 1;
let captured: ModuleContext | undefined;
const probe = defineModule({
  name: 'probe',
  version: '1.0.0',
  register(_app, context) {
    captured = context;
  },
  async mediaUsage(mediaId) {
    return mediaId === usedId ? [{ label: 'Запись «Главная» (ru)', href: '/admin/cms/entries/1' }] : [];
  },
});

async function setup(options: {
  locales?: readonly string[];
  logger?: CreateAppOptions['logger'];
  mediaMaxBytes?: number;
  wrapStorage?: (storage: Storage) => Storage;
} = {}) {
  const uploadsDir = await mkdtemp(join(tmpdir(), 'zveno-media-api-'));
  dirs.push(uploadsDir);
  const ctx = await createTestApp({ modules: [probe], uploadsDir, ...options });
  return { ...ctx, uploadsDir };
}

async function files(dir: string): Promise<string[]> {
  const entriesInDir = await readdir(dir, { recursive: true, withFileTypes: true });
  return entriesInDir.filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name)).sort();
}

async function upload(
  app: Awaited<ReturnType<typeof setup>>['app'],
  headers: Record<string, string>,
  list: Array<{ filename: string; type: string; data: Buffer }>,
) {
  const { payload, contentType } = multipart(list.map((file) => ({ name: 'file', ...file })));
  return app.inject({
    method: 'POST',
    url: '/api/media',
    headers: { ...headers, 'content-type': contentType },
    payload,
  });
}

test('author uploads JPEG and PNG in one request', async () => {
  const { app, login, uploadsDir } = await setup();
  const author = await login('author@zveno.local');
  const response = await upload(app, author.headers, [
    { filename: 'secret-name.jpg', type: 'image/jpeg', data: await jpeg(1200, 800) },
    { filename: 'logo.png', type: 'image/png', data: await png(300, 200) },
  ]);
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json();
  assert.equal(body.created.length, 2);
  assert.deepEqual(body.failed, []);
  for (const item of body.created) {
    assert.match(item.url, /^\/media\/\d{4}\/\d{2}\/[0-9a-f-]{36}\/original\./, item.url);
    assert.ok(item.variants.length > 0);
    for (const variant of item.variants) assert.match(variant.url, /^\/media\/\d{4}\/\d{2}\/[0-9a-f-]{36}\/w\d+\.(avif|webp)$/);
    assert.equal(item.uploadedBy, author.user.id);
    assert.deepEqual(item.alt, {});
  }
  const stored = await files(uploadsDir);
  assert.equal(stored.length, body.created.reduce((n: number, item: { variants: unknown[] }) => n + 1 + item.variants.length, 0));
  assert.ok(stored.every((path) => !path.includes('secret-name') && !path.includes('logo.png')));
});

test('non-images are rejected and nothing is stored', async () => {
  const { app, login, uploadsDir } = await setup();
  const author = await login('author@zveno.local');
  const response = await upload(app, author.headers, [
    { filename: 'notes.jpg', type: 'image/jpeg', data: Buffer.from('just some text, not a picture') },
    { filename: 'logo.svg', type: 'image/svg+xml', data: svg },
  ]);
  assert.equal(response.statusCode, 400, response.body);
  const body = response.json();
  assert.equal(body.error.code, 'validation_failed');
  assert.equal(body.error.details.failed.length, 2);
  assert.deepEqual(body.created, []);
  assert.deepEqual(body.failed.map((item: { name: string }) => item.name), ['notes.jpg', 'logo.svg']);
  assert.ok(body.failed.every((item: { message: string }) => item.message.length > 10));
  assert.deepEqual(await files(uploadsDir), []);
});

test('a file over the limit gives 413 and stores nothing', async () => {
  const { app, login, uploadsDir } = await setup();
  const author = await login('author@zveno.local');
  const response = await upload(app, author.headers, [
    { filename: 'big.jpg', type: 'image/jpeg', data: Buffer.alloc(300 * 1024, 7) },
  ]);
  assert.equal(response.statusCode, 413, response.body);
  assert.equal(response.json().error.code, 'payload_too_large');
  assert.equal(response.json().failed[0].message, 'Файл больше 200 КБ.');
  assert.deepEqual(await files(uploadsDir), []);
});

test('the next file in the same request is processed after an oversized one', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const response = await upload(app, author.headers, [
    { filename: 'big.jpg', type: 'image/jpeg', data: Buffer.alloc(300 * 1024, 7) },
    { filename: 'ok.png', type: 'image/png', data: await png(100, 100) },
    { filename: 'ok2.jpg', type: 'image/jpeg', data: await jpeg(100, 100) },
  ]);
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json();
  assert.deepEqual(body.created.map((item: { originalName: string }) => item.originalName), ['ok.png', 'ok2.jpg']);
  assert.deepEqual(body.failed.map((item: { name: string }) => item.name), ['big.jpg']);
});

test('anonymous gets 401 even with broken multipart; missing CSRF gets 403', async () => {
  const { app, login } = await setup();
  const anonymous = await app.inject({
    method: 'POST',
    url: '/api/media',
    headers: { origin, 'content-type': 'multipart/form-data; boundary=x' },
    payload: 'garbage',
  });
  assert.equal(anonymous.statusCode, 401);
  const author = await login('author@zveno.local');
  const { 'x-csrf-token': _token, ...withoutCsrf } = author.headers;
  const response = await upload(app, withoutCsrf, [
    { filename: 'a.png', type: 'image/png', data: await png(10, 10) },
  ]);
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, 'csrf_failed');
});

test('list searches by original name and paginates', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  await upload(app, author.headers, [
    { filename: 'Summer-beach.png', type: 'image/png', data: await png(20, 20) },
    { filename: 'winter.png', type: 'image/png', data: await png(20, 20) },
    { filename: 'autumn.png', type: 'image/png', data: await png(20, 20) },
  ]);
  const found = await app.inject({ method: 'GET', url: '/api/media?q=beach', headers: author.headers });
  assert.equal(found.statusCode, 200);
  assert.equal(found.json().total, 1);
  assert.equal(found.json().items[0].originalName, 'Summer-beach.png');
  const page = await app.inject({ method: 'GET', url: '/api/media?perPage=2&page=2', headers: author.headers });
  assert.equal(page.json().items.length, 1);
  assert.equal(page.json().total, 3);
  assert.equal((await app.inject({ method: 'GET', url: '/api/media' })).statusCode, 401);
});

test('alt editing: roles, locales and limits', async () => {
  const { app, login } = await setup({ locales: ['ru', 'en'] });
  const author = await login('author@zveno.local');
  const other = await login('author2@zveno.local', '127.0.0.2');
  const editor = await login('editor@zveno.local', '127.0.0.3');
  const created = (await upload(app, author.headers, [
    { filename: 'a.png', type: 'image/png', data: await png(20, 20) },
  ])).json().created[0];
  const patch = (headers: Record<string, string>, alt: Record<string, string>) =>
    app.inject({ method: 'PATCH', url: `/api/media/${created.id}`, headers, payload: { alt } });

  assert.equal((await patch(other.headers, { ru: 'чужой' })).statusCode, 403);
  const own = await patch(author.headers, { ru: '  Логотип  ' });
  assert.equal(own.statusCode, 200, own.body);
  assert.deepEqual(own.json().alt, { ru: 'Логотип' });
  const byEditor = await patch(editor.headers, { ru: 'Знак', en: 'Mark' });
  assert.equal(byEditor.statusCode, 200);
  assert.deepEqual(byEditor.json().alt, { ru: 'Знак', en: 'Mark' });

  const unknown = await patch(editor.headers, { de: 'Zeichen' });
  assert.equal(unknown.statusCode, 400);
  assert.ok(unknown.json().error.fields['alt.de']);
  const cleared = await patch(editor.headers, { ru: '   ', en: 'Mark' });
  assert.deepEqual(cleared.json().alt, { en: 'Mark' });
  const long = await patch(editor.headers, { ru: 'я'.repeat(501) });
  assert.equal(long.statusCode, 400);
  assert.ok(long.json().error.fields['alt.ru']);
  assert.equal((await patch(editor.headers, { ru: 'я'.repeat(500) })).statusCode, 200);
  const missing = await app.inject({ method: 'PATCH', url: '/api/media/9999', headers: editor.headers, payload: { alt: {} } });
  assert.equal(missing.statusCode, 404);
});

test('delete: permission, usage conflict, files removed', async () => {
  const { app, login, uploadsDir } = await setup();
  const author = await login('author@zveno.local');
  const editor = await login('editor@zveno.local', '127.0.0.3');
  const created = (await upload(app, author.headers, [
    { filename: 'used.png', type: 'image/png', data: await png(600, 400) },
    { filename: 'free.png', type: 'image/png', data: await png(600, 400) },
  ])).json().created as Array<{ id: number; key: string }>;
  const used = created.find((item) => item.id === usedId)!;
  const free = created.find((item) => item.id !== usedId)!;
  const before = await files(uploadsDir);

  const forbidden = await app.inject({ method: 'DELETE', url: `/api/media/${free.id}`, headers: author.headers });
  assert.equal(forbidden.statusCode, 403);

  const conflict = await app.inject({ method: 'DELETE', url: `/api/media/${used.id}`, headers: editor.headers });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().error.code, 'conflict');
  assert.deepEqual(conflict.json().error.details.usage, [{ label: 'Запись «Главная» (ru)', href: '/admin/cms/entries/1' }]);
  assert.deepEqual(await files(uploadsDir), before);

  const removed = await app.inject({ method: 'DELETE', url: `/api/media/${free.id}`, headers: editor.headers });
  assert.equal(removed.statusCode, 204);
  const after = await files(uploadsDir);
  assert.ok(after.length > 0 && after.length < before.length);
  assert.ok(after.every((path) => path.includes(used.key.split('/')[2]!)));
  assert.equal((await app.inject({ method: 'GET', url: `/api/media/${free.id}`, headers: editor.headers })).statusCode, 404);
});

test('GET /api/media/:id includes usage', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const created = (await upload(app, author.headers, [
    { filename: 'used.png', type: 'image/png', data: await png(20, 20) },
    { filename: 'free.png', type: 'image/png', data: await png(20, 20) },
  ])).json().created as Array<{ id: number }>;
  const used = (await app.inject({ method: 'GET', url: `/api/media/${usedId}`, headers: author.headers })).json();
  assert.equal(used.usage.length, 1);
  const free = (await app.inject({ method: 'GET', url: `/api/media/${created[1]!.id}`, headers: author.headers })).json();
  assert.deepEqual(free.usage, []);
});

test('context.media resolves and checks existence', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const created = (await upload(app, author.headers, [
    { filename: 'a.png', type: 'image/png', data: await png(1000, 500) },
  ])).json().created[0];
  assert.ok(captured);
  const resolved = await captured.media.resolve([created.id, 9999]);
  assert.deepEqual([...resolved.keys()], [created.id]);
  const item = resolved.get(created.id)!;
  assert.equal(item.url, created.url);
  assert.equal(item.width, 1000);
  assert.ok(item.variants.length > 0 && item.variants.every((variant) => variant.url.startsWith('/media/')));
  assert.deepEqual([...await captured.media.exists([created.id, 9999])], [created.id]);
});

test('a storage failure midway removes the keys already written', async () => {
  const { createMediaService } = await import('../packages/kernel/src/media/service.ts');
  const { MemoryMediaStore } = await import('../packages/kernel/src/media/store.ts');
  const { DiskStorage } = await import('../packages/kernel/src/storage/disk.ts');
  const dir = await mkdtemp(join(tmpdir(), 'zveno-media-api-'));
  dirs.push(dir);
  const disk = new DiskStorage(dir);
  let puts = 0;
  const storage = {
    put: async (...args: Parameters<typeof disk.put>) => {
      if (++puts === 3) throw new Error('disk full');
      return disk.put(...args);
    },
    get: (key: string) => disk.get(key),
    delete: (key: string) => disk.delete(key),
    publicUrl: (key: string) => disk.publicUrl(key),
  };
  const store = new MemoryMediaStore();
  const service = createMediaService({ store, storage, locales: ['ru'], usage: async () => [] });
  await assert.rejects(
    service.upload({ id: 1, permissions: ['media.upload'] }, { name: 'a.jpg', buffer: await jpeg(1200, 800) }),
    /disk full/,
  );
  assert.deepEqual(await files(dir), []);
  assert.equal((await store.list({ page: 1, perPage: 10 })).total, 0);
});

function withField(upload: { payload: Buffer; contentType: string }) {
  const boundary = upload.contentType.split('boundary=')[1]!;
  const closing = Buffer.from(`--${boundary}--\r\n`);
  const head = upload.payload.subarray(0, upload.payload.length - closing.length);
  const field = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="x"\r\n\r\nv\r\n`);
  return { payload: Buffer.concat([head, field, closing]), contentType: upload.contentType };
}

test('an extra field keeps the files already created and reports the limit', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const request = withField(multipart([{ name: 'file', filename: 'a.png', type: 'image/png', data: await png(20, 20) }]));
  const response = await app.inject({
    method: 'POST', url: '/api/media',
    headers: { ...author.headers, 'content-type': request.contentType }, payload: request.payload,
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().created.length, 1);
  assert.deepEqual(response.json().failed, [{ name: '', message: 'Лишние поля в запросе не принимаются.' }]);
});

test('more than 20 files keeps the first 20 and reports the limit', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const data = await png(10, 10);
  const response = await upload(app, author.headers,
    Array.from({ length: 21 }, (_, index) => ({ filename: `f${index}.png`, type: 'image/png', data })));
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().created.length, 20);
  assert.deepEqual(response.json().failed, [{ name: '', message: 'В запросе больше 20 файлов.' }]);
});

test('empty and non-multipart requests use the error envelope', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const empty = await upload(app, author.headers, []);
  assert.equal(empty.statusCode, 400, empty.body);
  assert.equal(empty.json().error.code, 'validation_failed');
  assert.equal(empty.json().error.message, 'Выберите файлы для загрузки.');
  assert.deepEqual(empty.json().created, []);
  const json = await app.inject({ method: 'POST', url: '/api/media', headers: author.headers, payload: { a: 1 } });
  assert.equal(json.statusCode, 400, json.body);
  assert.equal(json.json().error.code, 'validation_failed');
});

test('a storage failure on a later file stops the batch and keeps earlier files', async () => {
  let puts = 0;
  const { app, login, uploadsDir } = await setup({
    wrapStorage: (disk) => ({
      put: async (...args) => {
        if (++puts === 4) throw new Error('disk full');
        return disk.put(...args);
      },
      get: (key) => disk.get(key),
      delete: (key) => disk.delete(key),
      publicUrl: (key) => disk.publicUrl(key),
    }),
  });
  const author = await login('author@zveno.local');
  const data = await png(20, 20);
  const response = await upload(app, author.headers, [
    { filename: 'a.png', type: 'image/png', data },
    { filename: 'b.png', type: 'image/png', data },
    { filename: 'c.png', type: 'image/png', data },
  ]);
  assert.equal(response.statusCode, 201, response.body);
  assert.deepEqual(response.json().created.map((item: { originalName: string }) => item.originalName), ['a.png']);
  assert.deepEqual(response.json().failed, [{ name: 'b.png', message: 'Не удалось сохранить файл. Повторите позже.' }]);
  assert.equal((await files(uploadsDir)).length, 1 + response.json().created[0].variants.length);
});

test('a storage failure on the only file answers 500 and logs no filename or storage details', async (t) => {
  const lines: string[] = [];
  const { app, login, uploadsDir } = await setup({
    logger: { stream: { write: (line) => { lines.push(line); } } },
    wrapStorage: (disk) => ({
      put: async () => { throw new Error('PRIVATE_STORAGE_ERROR'); },
      get: (key) => disk.get(key),
      delete: (key) => disk.delete(key),
      publicUrl: (key) => disk.publicUrl(key),
    }),
  });
  t.after(() => app.close());
  const author = await login('author@zveno.local');
  const response = await upload(app, author.headers, [
    { filename: 'private-filename.png', type: 'image/png', data: await png(20, 20) },
  ]);
  assert.equal(response.statusCode, 500, response.body);
  assert.equal(response.json().error.code, 'internal_error');
  assert.deepEqual(response.json().created, []);
  assert.equal(response.json().failed.length, 1);
  assert.deepEqual(await files(uploadsDir), []);
  assert.doesNotMatch(lines.join(''), /private-filename|PRIVATE_STORAGE_ERROR/);
  const event = lines.map((line) => JSON.parse(line)).find((entry) => entry.event === 'media_upload_failed');
  assert.equal(event?.route, '/api/media');
  assert.equal(event.status, 500);
  assert.match(event.requestId, /^[\da-f-]{36}$/);
});

test('size limit messages use KB below 1 MB and MB with one decimal', async () => {
  const big = (bytes: number) => [{ filename: 'big.jpg', type: 'image/jpeg', data: Buffer.alloc(bytes, 7) }];
  for (const [limit, text] of [[5.5 * 1024 * 1024, 'Файл больше 5,5 МБ.'], [20 * 1024 * 1024, 'Файл больше 20 МБ.']] as const) {
    const { app, login } = await setup({ mediaMaxBytes: limit });
    const author = await login('author@zveno.local');
    const response = await upload(app, author.headers, big(limit + 10));
    assert.equal(response.statusCode, 413);
    assert.equal(response.json().failed[0].message, text);
  }
});

test('ownership follows the media.edit permission', async () => {
  const { createMediaService } = await import('../packages/kernel/src/media/service.ts');
  const { MemoryMediaStore } = await import('../packages/kernel/src/media/store.ts');
  const { DiskStorage } = await import('../packages/kernel/src/storage/disk.ts');
  const dir = await mkdtemp(join(tmpdir(), 'zveno-media-api-'));
  dirs.push(dir);
  const service = createMediaService({ store: new MemoryMediaStore(), storage: new DiskStorage(dir), locales: ['ru'], usage: async () => [] });
  const owner = { id: 3, permissions: ['media.upload'] };
  const media = await service.upload(owner, { name: 'a.png', buffer: await png(10, 10) });
  await assert.rejects(service.updateAlt({ id: 4, permissions: ['media.upload'] }, media.id, { ru: 'x' }), { status: 403 });
  assert.deepEqual((await service.updateAlt(owner, media.id, { ru: 'x' })).alt, { ru: 'x' });
  assert.deepEqual((await service.updateAlt({ id: 2, permissions: ['media.edit'] }, media.id, { ru: 'y' })).alt, { ru: 'y' });
});

test('original names are cleaned', async () => {
  const { cleanFileName, createMediaService } = await import('../packages/kernel/src/media/service.ts');
  const { MemoryMediaStore } = await import('../packages/kernel/src/media/store.ts');
  const { DiskStorage } = await import('../packages/kernel/src/storage/disk.ts');
  assert.equal(cleanFileName('  \u202Egpj.png\u0007\u2067 '), 'gpj.png');
  assert.equal(cleanFileName('\u202E\u0000'), 'файл');
  assert.equal(cleanFileName(''), 'файл');
  assert.equal(Array.from(cleanFileName('😀'.repeat(300))).length, 255);
  const dir = await mkdtemp(join(tmpdir(), 'zveno-media-api-'));
  dirs.push(dir);
  const service = createMediaService({ store: new MemoryMediaStore(), storage: new DiskStorage(dir), locales: ['ru'], usage: async () => [] });
  const media = await service.upload({ id: 1, permissions: [] }, { name: '\u202Ex.png\n', buffer: await png(10, 10) });
  assert.equal(media.originalName, 'x.png');
});

test('resolve and exists tolerate duplicate ids', async () => {
  const { app, login } = await setup();
  const author = await login('author@zveno.local');
  const created = (await upload(app, author.headers, [
    { filename: 'a.png', type: 'image/png', data: await png(20, 20) },
  ])).json().created[0];
  assert.ok(captured);
  assert.equal((await captured.media.resolve([created.id, created.id, 9999, 9999])).size, 1);
  assert.deepEqual([...await captured.media.exists([created.id, created.id, 9999])], [created.id]);
  // Untyped module calls must not hold a database connection while reading storage.
  const invalid = JSON.parse('{"verifyFiles":true,"transaction":{}}');
  await assert.rejects(captured.media.exists([created.id], invalid), /outside a transaction/);
});
