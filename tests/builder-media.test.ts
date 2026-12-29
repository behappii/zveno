import assert from 'node:assert/strict';
import test from 'node:test';
import { withBuilder } from '../modules/builder/src/index.ts';
import { multipart } from './helpers/multipart.ts';
import { png } from './helpers/images.ts';
import { createTestApp } from './helpers/app.ts';
import { MemoryBuilderStore } from './helpers/builder.ts';

test('builder media references include drafts, publications and older revisions of unavailable blocks', async (t) => {
  const store = new MemoryBuilderStore();
  const { app, login } = await createTestApp({ modules: withBuilder([], { store }) });
  t.after(() => app.close());
  const editor = await login('editor@zveno.local');
  const author = await login('author@zveno.local');
  const { payload, contentType } = multipart(await Promise.all([1, 2, 3].map(async (id) => ({
    name: 'file', filename: id + '.png', type: 'image/png', data: await png(20, 20),
  }))));
  const upload = await app.inject({
    method: 'POST', url: '/api/media', headers: { ...editor.headers, 'content-type': contentType }, payload,
  });
  assert.equal(upload.json().created.length, 3);
  const usage = async (id: number, headers = editor.headers) =>
    (await app.inject({ url: '/api/media/' + id, headers })).json().usage;
  const document = (mediaId: number) => ({
    schemaVersion: 1 as const, roots: [{
      id: crypto.randomUUID(), type: 'builder/section', props: {}, version: 1,
      children: [{
        id: crypto.randomUUID(), type: 'missing/cards', version: 1,
        props: { items: [{ image: { mediaId } }, { image: { mediaId } }] },
      }],
    }],
  });
  const first = await store.create({
    kind: 'page', key: 'properties', locale: 'ru', title: 'Квартиры', document: document(1),
  }, 1);
  await store.publish(first.id, 1, 1);
  await store.save(first.id, 1, document(2), 'Дома', 1);
  const hidden = [{ label: 'Используется в недоступном документе конструктора' }];
  assert.deepEqual(await usage(1, author.headers), hidden);
  const place = [{ label: 'Дома (RU)', href: '/admin/builder/pages/' + first.id }];
  assert.deepEqual(await usage(1), place);
  assert.deepEqual(await usage(2), place);
  assert.deepEqual(await usage(3), []);
  await store.create({
    kind: 'template', key: 'estate/property', locale: 'ru', title: 'Отключена', document: document(3),
  }, 1);
  assert.deepEqual(await usage(3), hidden);
  await store.publish(first.id, 2, 1);
  assert.deepEqual(await usage(1), place);
  assert.deepEqual(await usage(1, author.headers), hidden);
  assert.deepEqual(await usage(2), place);
});
