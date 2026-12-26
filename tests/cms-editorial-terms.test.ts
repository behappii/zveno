import assert from 'node:assert/strict';
import test from 'node:test';
import { createTermService } from '../modules/cms/src/taxonomies/service.ts';
import type { Term, TermStore, TermTransaction } from '../modules/cms/src/taxonomies/store.ts';

function termStore() {
  const rows = new Map<number, Term>();
  const used = new Set<number>();
  let nextId = 1;
  const store: TermStore & TermTransaction = {
    async find(id) { return rows.get(id) ?? null; },
    async list({ taxonomy, locale }) {
      return [...rows.values()].filter((row) => row.locale === locale && row.taxonomy === taxonomy);
    },
    async insert(input) {
      const row = { ...input, id: nextId++ };
      rows.set(row.id, row);
      return row;
    },
    async update(id, patch) {
      const row = { ...rows.get(id)!, ...patch };
      rows.set(id, row);
      return row;
    },
    async remove(id) { rows.delete(id); },
    async inUse(id) { return used.has(id); },
    mutate(_scope, _deleting, work) { return work(store); },
  };
  return { store, used };
}

test('category links reject cycles, cross-locale parents and flat taxonomies', async () => {
  const { store, used } = termStore();
  const terms = createTermService(store, ['ru', 'fr']);
  const scope = { taxonomy: 'category', locale: 'ru' };
  const parent = await terms.create({ ...scope, slug: 'news', name: 'Новости' });
  const child = await terms.create({ ...scope, slug: 'local', name: 'Город', parentId: parent.id });
  const tag = await terms.create({ ...scope, taxonomy: 'tag', slug: 'events', name: 'События' });
  const translated = await terms.translate(parent.id, { locale: 'fr', slug: 'actualites', name: 'Actualités' });
  assert.equal(translated.translationGroup, parent.translationGroup);
  for (const [id, parentId, status] of [
    [parent.id, child.id, 409], [parent.id, parent.id, 409], [child.id, translated.id, 422],
    [child.id, tag.id, 422], [tag.id, parent.id, 422],
  ]) {
    await assert.rejects(() => terms.update(id, { parentId }), { status });
  }
  assert.equal((await terms.find(child.id)).parentId, parent.id);
  used.add(child.id);
  await assert.rejects(() => terms.remove(child.id), { status: 409 });
  assert.deepEqual(await terms.list(scope), [parent, child]);
});

test('removing a locale from the site also protects its terms from direct ID access', async () => {
  const { store } = termStore();
  const original = createTermService(store, ['ru', 'fr']);
  const hidden = await original.create({ taxonomy: 'tag', locale: 'fr', slug: 'ville', name: 'Ville' });
  const current = createTermService(store, ['ru']);
  await assert.rejects(() => current.find(hidden.id), { status: 404 });
  await assert.rejects(() => current.update(hidden.id, { name: 'Изменение' }), { status: 404 });
  await assert.rejects(() => current.translate(hidden.id, { locale: 'ru', name: 'Город', slug: 'city' }), { status: 404 });
  await assert.rejects(() => current.remove(hidden.id), { status: 404 });
  assert.deepEqual(await original.find(hidden.id), hidden);
});
