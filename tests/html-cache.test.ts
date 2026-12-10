import assert from 'node:assert/strict';
import test from 'node:test';
import { createHtmlCache } from '../packages/kernel/src/html-cache.ts';

const key = (path: string, locale = 'ru', theme = '/themes/default/1.0.0/assets') => ({ path, locale, theme });

test('keys include the path, locale and active theme version', () => {
  const cache = createHtmlCache();
  const access = cache.begin();
  access.set(key('/blog'), 'first');
  access.set(key('/blog', 'en'), 'English');
  access.set(key('/blog', 'ru', '/themes/default/2.0.0/assets'), 'second');
  assert.equal(cache.begin().get(key('/blog')), 'first');
  assert.equal(cache.begin().get(key('/blog', 'en')), 'English');
  assert.equal(cache.begin().get(key('/blog', 'ru', '/themes/default/2.0.0/assets')), 'second');
  assert.equal(cache.begin().get(key('/about')), undefined);
});

test('TTL expires at the boundary, even when the response was recently read', () => {
  let time = 0;
  const cache = createHtmlCache({ now: () => time, ttlMs: 60 });
  cache.begin().set(key('/'), 'page');
  time = 59;
  assert.equal(cache.begin().get(key('/')), 'page');
  time = 60;
  assert.equal(cache.begin().get(key('/')), undefined);
});

test('LRU eviction respects both entry count and UTF-8 byte budget', () => {
  const cache = createHtmlCache({ maxDocuments: 2, maxBytes: 8, maxEntryBytes: 8 });
  cache.begin().set(key('/a'), 'я');
  cache.begin().set(key('/b'), 'и');
  assert.equal(cache.begin().get(key('/a')), 'я');
  cache.begin().set(key('/c'), 'ы');
  assert.equal(cache.begin().get(key('/b')), undefined, 'least recently used entry');
  cache.begin().set(key('/d'), '🙂🙂');
  assert.equal(cache.begin().get(key('/c')), undefined);
  assert.equal(cache.begin().get(key('/a')), undefined, 'eight bytes leave no room for any other entry');
  assert.equal(cache.begin().get(key('/d')), '🙂🙂');
});

test('an oversized document is skipped without displacing other entries', () => {
  const cache = createHtmlCache({ maxDocuments: 5, maxBytes: 10, maxEntryBytes: 4 });
  cache.begin().set(key('/regular'), '🙂');
  cache.begin().set(key('/large'), '🙂я');
  assert.equal(cache.begin().get(key('/regular')), '🙂');
  assert.equal(cache.begin().get(key('/large')), undefined);
});

test('a stale generation cannot read or repopulate the cache after invalidation', () => {
  const cache = createHtmlCache();
  const old = cache.begin();
  old.set(key('/blog'), 'old');
  cache.invalidate();
  assert.equal(cache.begin().get(key('/blog')), undefined);
  cache.begin().set(key('/blog'), 'fresh');
  old.set(key('/blog'), 'late');
  old.set(key('/about'), 'late on a cache miss');
  assert.equal(old.get(key('/blog')), undefined);
  assert.equal(cache.begin().get(key('/blog')), 'fresh');
  assert.equal(cache.begin().get(key('/about')), undefined);
});
