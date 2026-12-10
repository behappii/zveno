import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import Fastify from 'fastify';
import { createApp } from '../packages/kernel/src/index.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { siteConfig } from '../site.config.ts';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import { registerDiskMedia } from '../packages/kernel/src/storage/routes.ts';
import { storageContract } from './helpers/storage-contract.ts';

storageContract('disk', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-disk-'));
  return { storage: new DiskStorage(root), cleanup: () => rm(root, { recursive: true, force: true }) };
});

test('serves stored files at /media with immutable caching and refuses escapes', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'zveno-media-'));
  const root = join(parent, 'uploads');
  await writeFile(join(parent, 'secret.txt'), 'TOP SECRET');
  const storage = new DiskStorage(root);
  await storage.put('2026/10/abc/original.jpg', Readable.from(Buffer.from('jpeg-bytes')), { contentType: 'image/jpeg' });
  const app = Fastify();
  registerDiskMedia(app, root);
  try {
    const ok = await app.inject('/media/2026/10/abc/original.jpg');
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers['content-type'], 'image/jpeg');
    assert.equal(ok.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(ok.headers['x-content-type-options'], 'nosniff');
    assert.equal(storage.publicUrl('2026/10/abc/original.jpg'), '/media/2026/10/abc/original.jpg');
    for (const url of ['/media/..%2fsecret.txt', '/media/%2e%2e/secret.txt', '/media/%E0%A4%A', '/media/missing.jpg', '/media/']) {
      const response = await app.inject(url);
      assert.ok([400, 404].includes(response.statusCode), `${url}: ${response.statusCode}`);
      assert.equal(response.body.includes('TOP SECRET'), false);
    }
  } finally {
    await app.close();
    await rm(parent, { recursive: true, force: true });
  }
});

test('refuses non-image files and unfinished uploads in /media', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-media-'));
  await mkdir(join(root, 'a'), { recursive: true });
  for (const name of ['a/x.svg', 'a/x.html', 'a/x.txt', 'a/x.jpg.abc.part']) await writeFile(join(root, name), 'DATA');
  const app = Fastify();
  registerDiskMedia(app, root);
  try {
    for (const name of ['x.svg', 'x.html', 'x.txt', 'x.jpg.abc.part']) {
      assert.equal((await app.inject(`/media/a/${name}`)).statusCode, 404, name);
    }
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('answers 404 when the file vanishes before it is opened', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-media-'));
  await writeFile(join(root, 'gone.png'), 'DATA');
  const app = Fastify();
  registerDiskMedia(app, root);
  // Каталог с именем картинки: stat проходит, но это не файл, а чтение упало бы.
  await mkdir(join(root, 'dir.png'));
  try {
    assert.equal((await app.inject('/media/dir.png')).statusCode, 404);
    await rm(join(root, 'gone.png'));
    assert.equal((await app.inject('/media/gone.png')).statusCode, 404);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('leaves no partial file after a failed put', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-disk-'));
  const storage = new DiskStorage(root);
  try {
    const body = new Readable({
      read() {
        this.push(Buffer.from('half'));
        this.destroy(new Error('boom'));
      },
    });
    await assert.rejects(() => storage.put('a/b.png', body, { contentType: 'image/png' }), /boom/);
    assert.deepEqual(await readdir(join(root, 'a')), []);
    await assert.rejects(() => storage.get('a/b.png'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('createApp serves /media from the injected DiskStorage root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-injected-'));
  const storage = new DiskStorage(root);
  await storage.put('x/y.png', Readable.from(Buffer.from('PNG')), { contentType: 'image/png' });
  const { app } = await createApp(
    { ...siteConfig, modules: [] },
    { authStore: new MemoryAuthStore(), logger: false, adminDir: null, storage },
  );
  try {
    const response = await app.inject('/media/x/y.png');
    assert.equal(response.statusCode, 200);
    assert.equal(response.body, 'PNG');
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
