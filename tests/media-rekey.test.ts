import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { rekeyMedia } from '../packages/kernel/src/media/rekey.ts';
import { MemoryMediaStore, type NewMedia } from '../packages/kernel/src/media/store.ts';
import { DiskStorage } from '../packages/kernel/src/storage/disk.ts';
import type { Storage } from '../packages/kernel/src/storage/storage.ts';

const legacy = (name: string): NewMedia => ({
  key: `media/2026/10/${name}/original.jpg`,
  originalName: `${name}.jpg`,
  mime: 'image/jpeg',
  size: 3,
  width: 4,
  height: 3,
  alt: {},
  variants: [
    { format: 'avif', width: 4, height: 3, key: `media/2026/10/${name}/w4.avif`, size: 2 },
    { format: 'webp', width: 4, height: 3, key: `media/2026/10/${name}/w4.webp`, size: 2 },
  ],
  uploadedBy: null,
});

async function seed(storage: Storage, record: NewMedia) {
  for (const key of [record.key, ...record.variants.map((variant) => variant.key)]) {
    await storage.put(key, Readable.from(Buffer.from(`bytes:${key}`)), { contentType: 'application/octet-stream' });
  }
}

const exists = (path: string) => stat(path).then(() => true, () => false);

test('pending removals cannot be selected or updated by rekey', async () => {
  const store = new MemoryMediaStore();
  const { id } = await store.insert(legacy('pending'));
  await store.reserveRemoval(id, async () => {});
  assert.deepEqual(await store.findByKeyPrefix('media/'), []);
  await assert.rejects(store.replaceKeys(id, 'new.png', []), /pending removal/);
});

test('rekey moves legacy media/ keys, leaves new keys alone and is idempotent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-rekey-'));
  try {
    const storage = new DiskStorage(root);
    const store = new MemoryMediaStore();
    const old = await store.insert(legacy('aaa'));
    await seed(storage, legacy('aaa'));
    const fresh = await store.insert({ ...legacy('bbb'), key: '2026/10/bbb/original.jpg', variants: [] });
    await seed(storage, { ...legacy('bbb'), key: '2026/10/bbb/original.jpg', variants: [] });

    const dry = await rekeyMedia({ store, storage, dryRun: true });
    assert.equal(dry.rows, 1);
    assert.equal(dry.objects, 3);
    assert.equal((await store.findById(old.id))!.key, 'media/2026/10/aaa/original.jpg');
    assert.ok(await exists(join(root, 'media/2026/10/aaa/original.jpg')));
    assert.equal(await exists(join(root, '2026/10/aaa/original.jpg')), false);

    const result = await rekeyMedia({ store, storage });
    assert.deepEqual([result.rows, result.copied, result.deleted, result.failed.length], [1, 3, 3, 0]);
    const moved = (await store.findById(old.id))!;
    assert.equal(moved.key, '2026/10/aaa/original.jpg');
    assert.deepEqual(moved.variants.map((variant) => variant.key), ['2026/10/aaa/w4.avif', '2026/10/aaa/w4.webp']);
    assert.equal(await readFile(join(root, '2026/10/aaa/w4.avif'), 'utf8'), 'bytes:media/2026/10/aaa/w4.avif');
    assert.equal(await exists(join(root, 'media')), true, 'empty directories are not an error');
    assert.equal(await exists(join(root, 'media/2026/10/aaa/original.jpg')), false);
    assert.equal((await store.findById(fresh.id))!.key, '2026/10/bbb/original.jpg');

    const again = await rekeyMedia({ store, storage });
    assert.deepEqual([again.rows, again.objects, again.copied], [0, 0, 0]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rekey resumes after a partial failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-rekey-'));
  try {
    const disk = new DiskStorage(root);
    const store = new MemoryMediaStore();
    const row = await store.insert(legacy('ccc'));
    await seed(disk, legacy('ccc'));
    // Запись второго варианта падает: строка не обновляется, старые файлы целы.
    const flaky: Storage = {
      get: (key) => disk.get(key),
      delete: (key) => disk.delete(key),
      publicUrl: (key) => disk.publicUrl(key),
      put: async (key, body, options) => {
        if (key.endsWith('w4.webp')) {
          body.destroy();
          throw new Error('disk full');
        }
        return disk.put(key, body, options);
      },
    };
    const first = await rekeyMedia({ store, storage: flaky });
    assert.equal(first.failed.length, 1);
    assert.equal(first.deleted, 0);
    assert.equal((await store.findById(row.id))!.key, 'media/2026/10/ccc/original.jpg');
    assert.ok(await exists(join(root, 'media/2026/10/ccc/w4.webp')));

    // Источник одного из файлов уже пропал, а цель есть (прерванный прошлый запуск).
    await disk.delete('media/2026/10/ccc/original.jpg');
    const second = await rekeyMedia({ store, storage: disk });
    assert.deepEqual([second.failed.length, second.alreadyThere, second.copied, second.deleted], [0, 1, 2, 3]);
    assert.equal((await store.findById(row.id))!.key, '2026/10/ccc/original.jpg');
    assert.equal(await readFile(join(root, '2026/10/ccc/original.jpg'), 'utf8'), 'bytes:media/2026/10/ccc/original.jpg');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rekey reports a row whose file is missing everywhere and keeps the row', async () => {
  const root = await mkdtemp(join(tmpdir(), 'zveno-rekey-'));
  try {
    const storage = new DiskStorage(root);
    const store = new MemoryMediaStore();
    const row = await store.insert(legacy('ddd'));
    const result = await rekeyMedia({ store, storage });
    assert.equal(result.failed.length, 1);
    assert.equal((await store.findById(row.id))!.key, 'media/2026/10/ddd/original.jpg');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
