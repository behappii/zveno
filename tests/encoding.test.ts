import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { sendCmsHtml } from '../modules/cms/src/public/render.ts';

test('public HTML declares UTF-8 explicitly', async () => {
  const app = Fastify();
  try {
    app.get('/page', async (_request, reply) => sendCmsHtml(reply, 'ru', {
      head: '<title>Проверка</title>', body: '<main>Сайт из звеньев</main>',
    }));
    app.get('/missing', async (_request, reply) => sendCmsHtml(reply, 'en', {
      head: '<title>Missing</title>', body: '<main>Page not found</main>',
    }, 404));
    const page = await app.inject('/page');
    assert.equal(page.statusCode, 200);
    assert.match(String(page.headers['content-type']), /^text\/html;\s*charset=utf-8$/i);
    assert.equal(page.body, '<!doctype html><html lang="ru"><head><title>Проверка</title></head><body><main>Сайт из звеньев</main></body></html>');
    assert.deepEqual(page.rawPayload, Buffer.from(page.body, 'utf8'));
    const missing = await app.inject('/missing');
    assert.equal(missing.statusCode, 404);
    assert.match(String(missing.headers['content-type']), /charset=utf-8/i);
    assert.match(missing.body, /<html lang="en">/);
  } finally { await app.close(); }
});
