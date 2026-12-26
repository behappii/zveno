import assert from 'node:assert/strict';
import test from 'node:test';
import { createRealEstateModule } from '../examples/real-estate/index.ts';

test('property samples and the public projection do not disclose unpublished listings or private notes', async () => {
  const source = [
    { slug: 'sea', title: 'Квартира', price: 100, published: true, notes: 'Private' },
    { slug: 'hidden', title: 'Закрыто', price: 200, published: false },
  ];
  const [property] = createRealEstateModule(source).builder.targets;
  assert.deepEqual(await property.samples('ru'), [{ slug: 'sea', label: 'Квартира' }]);
  assert.deepEqual(await property.resolve({ slug: 'sea', locale: 'ru' }), {
    title: 'Квартира', price: 100, photos: [],
  });
  source[0].published = false;
  assert.deepEqual(await property.samples('ru'), []);
  assert.equal(await property.resolve({ slug: 'sea', locale: 'ru' }), null);
});
