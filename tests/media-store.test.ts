import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryMediaStore, type NewMedia } from '../packages/kernel/src/media/store.ts';

function sample(name: string, extra: Partial<NewMedia> = {}): NewMedia {
  return {
    key: `k/${name}`,
    originalName: name,
    mime: 'image/png',
    size: 10,
    width: 4,
    height: 3,
    alt: {},
    variants: [],
    uploadedBy: null,
    ...extra,
  };
}

test('memory media store: insert, findMany, remove', async () => {
  const store = new MemoryMediaStore();
  const a = await store.insert(sample('a.png'));
  const b = await store.insert(sample('b.png'));
  assert.equal(a.id, 1);
  assert.ok(a.createdAt instanceof Date);
  assert.deepEqual((await store.findMany([b.id, a.id, 99])).map((m) => m.id).sort(), [1, 2]);
  assert.equal((await store.findById(99)), null);
  await store.remove(a.id);
  assert.equal(await store.findById(a.id), null);
  const copy = await store.findById(b.id);
  copy!.originalName = 'changed';
  assert.equal((await store.findById(b.id))!.originalName, 'b.png');
});

test('memory media store: list, search and pages', async () => {
  const store = new MemoryMediaStore();
  const base = Date.now();
  await store.insert(sample('Cat.png', { createdAt: new Date(base) }));
  await store.insert(sample('100%_done.png', { createdAt: new Date(base + 1000) }));
  await store.insert(sample('dog.png', { createdAt: new Date(base + 2000) }));
  const all = await store.list({ page: 1, perPage: 10 });
  assert.deepEqual(all.items.map((m) => m.originalName), ['dog.png', '100%_done.png', 'Cat.png']);
  assert.equal(all.total, 3);
  assert.deepEqual((await store.list({ q: 'CAT', page: 1, perPage: 10 })).items.map((m) => m.originalName), ['Cat.png']);
  assert.equal((await store.list({ q: '%', page: 1, perPage: 10 })).total, 1);
  assert.equal((await store.list({ q: '_', page: 1, perPage: 10 })).total, 1);
  assert.equal((await store.list({ q: 'o', page: 1, perPage: 10 })).total, 2);
  const page2 = await store.list({ page: 2, perPage: 2 });
  assert.deepEqual(page2.items.map((m) => m.originalName), ['Cat.png']);
  assert.equal(page2.total, 3);
});

test('memory media store: updateAlt replaces alt', async () => {
  const store = new MemoryMediaStore();
  const a = await store.insert(sample('a.png', { alt: { ru: 'один', en: 'one' } }));
  const updated = await store.updateAlt(a.id, { ru: 'два' });
  assert.deepEqual(updated!.alt, { ru: 'два' });
  assert.deepEqual((await store.findById(a.id))!.alt, { ru: 'два' });
  assert.equal(await store.updateAlt(99, {}), null);
});
