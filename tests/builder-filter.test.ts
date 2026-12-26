import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { realEstate } from '../examples/real-estate/index.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { createTestApp } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

test('public filters isolate groups, reset the page and preserve other filters without JS', async (t) => {
  const store = new MemoryBuilderStore();
  const modules = withBuilder([realEstate], { store });
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-filters-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await buildSiteTheme({ directory: 'packages/theme-default', modules, outDir });
  const { app, login } = await createTestApp({ modules, themesRoot: join(outDir, 'themes') });
  t.after(() => app.close());
  const node = (name: string, props: Record<string, string>) => ({
    id: crypto.randomUUID(), type: 'real-estate/' + name, version: 1, props,
  });
  const document = { schemaVersion: 1 as const, roots: [
    node('filter', { group: 'rent' }), node('catalog', { group: 'rent', limit: '3' }),
    node('filter', {}), node('catalog', { limit: '3' }),
  ] };
  const draft = await store.create({ document, title: 'Выбор', key: 'search', kind: 'page', locale: 'ru' }, 1);
  await store.publish(draft.id, 1, 1);
  async function get(query: string) {
    const response = await app.inject('/pages/ru/search?' + query);
    assert.equal(response.statusCode, 200, response.body.slice(0, 300));
    return response.body;
  }
  const query = 'rent.city=sea&rent.page=2&city=park&token=private-value';
  const html = await get(query);
  assert.equal(await get(query), html);
  assert.doesNotMatch(html, /private-value|Квартира у моря|Квартира на ремонте/);
  assert.match(html, /Квартира на сопке/);
  assert.match(html, /Студия у парка/);
  assert.match(html, /Лофт в центре/);
  const forms = [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)].map((match) => match[0]);
  const form = forms.find((part) => part.includes('name="rent.city"'));
  assert.ok(form);
  assert.doesNotMatch(form, /rent\.page/);
  assert.match(form, /name="city" value="park"/);
  assert.match(html, /href="\?[^"]*city=park[^"]*rent.city=sea/);
  const fallback = await get('rent.city=bogus&rent.page=-1&city=park&page=999999');
  assert.match(fallback, /Квартира у моря/);
  assert.match(fallback, /Студия у парка/);
  const editor = await login('editor@zveno.local');
  const preview = await app.inject({
    method: 'POST', headers: editor.headers, url: '/api/builder/documents/' + draft.id + '/preview',
    payload: { title: draft.title, document },
  });
  assert.equal(preview.statusCode, 200, preview.body.slice(0, 300));
  assert.match(preview.json().html, /<fieldset disabled/);
});

test('the example serves the two local apartment photos only', async (t) => {
  const { app } = await createTestApp({ modules: [realEstate], public: { assetBase: '/', render: () => ({ head: '', body: '' }) } });
  t.after(() => app.close());
  for (const id of ['sea', 'park']) {
    const response = await app.inject('/real-estate/images/' + id + '.jpg');
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'image/jpeg');
    assert.deepEqual([...response.rawPayload.subarray(0, 3)], [255, 216, 255]);
  }
  assert.equal((await app.inject('/real-estate/images/hidden.jpg')).statusCode, 404);
});

test('each loader receives only its declared single-valued query parameters', async () => {
  const { pageQuery } = await import('../modules/builder/src/query.ts');
  const source = (group: string, queryKeys: string[]) => ({
    block: { type: 'shop/catalog', id: crypto.randomUUID(), props: { group }, version: 1 },
    definition: { name: 'catalog', label: 'Catalog', category: 'Shop', fields: [], version: 1, queryKeys },
  });
  const rent = source('rent', ['city', 'page']);
  const shop = source('shop', ['city']);
  const view = pageQuery([rent, shop], {
    'rent.city': 'sea', 'rent.page': ['1', '2'], 'shop.city': 'park', 'shop.secret': 'internal', token: 'private',
  });
  assert.deepEqual(view(rent), { query: { city: 'sea' }, navigation: { prefix: 'rent.', preserved: { 'shop.city': 'park' } } });
  assert.deepEqual(view(shop).query, { city: 'park' });
  assert.deepEqual(view(source('rent', [])).query, {});
});
