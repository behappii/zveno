import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotoLoader, type PhotoPreview } from '../modules/cms/admin/post/photo-loader.ts';

function photo(id: number): PhotoPreview {
  return { id, url: `/media/${id}`, originalName: `${id}.png`, alt: { ru: String(id) }, variants: [] };
}

for (const count of [1, 20, 100, 201]) {
  test(`one editor batches ${count} photo previews and maps out-of-order results by ID`, async () => {
    const calls: number[][] = [];
    const load = createPhotoLoader(async ids => {
      calls.push([...ids]);
      return { items: [...ids].reverse().map(photo) };
    });
    const ids = Array.from({ length: count }, (_, i) => i + 1);
    const results = await Promise.all([...ids, 1, count].map(load));
    assert.deepEqual(results, [...ids, 1, count].map(photo));
    assert.equal(calls.length, Math.ceil(count / 100));
    assert.ok(calls.every(request => request.length <= 100));
    assert.deepEqual(calls.flat(), ids);
  });
}

test('a late duplicate shares the pending request but a new editor fetches fresh metadata', async () => {
  let release!: (response: { items: PhotoPreview[] }) => void;
  const pending = new Promise<{ items: PhotoPreview[] }>(resolve => { release = resolve; });
  let calls = 0;
  const load = createPhotoLoader(async () => ++calls === 1 ? pending : { items: [photo(7)] });
  const first = load(7);
  await Promise.resolve();
  const second = load(7);
  const newer = { ...photo(7), alt: { ru: 'Другой сайт' } };
  assert.deepEqual(await createPhotoLoader(async () => ({ items: [newer] }))(7), newer);
  release({ items: [photo(7)] });
  assert.deepEqual(await Promise.all([first, second]), [photo(7), photo(7)]);
  assert.equal(calls, 1);
  assert.deepEqual(await load(7), photo(7));
  assert.equal(calls, 2);
});

test('missing files and invalid IDs affect only their own previews, failed batches can be retried', async () => {
  const calls: number[][] = [];
  const load = createPhotoLoader(async ids => {
    calls.push([...ids]);
    if (calls.length === 2) throw new Error('unavailable');
    return { items: [photo(9)] };
  });
  assert.deepEqual(await Promise.all([0, 9, 2 ** 31, 8, 9].map(load)), [undefined, photo(9), undefined, undefined, photo(9)]);
  assert.deepEqual(await Promise.all([8, 9].map(load)), [undefined, undefined]);
  assert.deepEqual(await load(9), photo(9));
  assert.deepEqual(calls, [[9, 8], [8, 9], [9]]);
});
