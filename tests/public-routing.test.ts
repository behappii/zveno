import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePublicPath, publicPath } from '../modules/cms/src/paths.ts';

const locales = ['ru', 'en'] as const;

test('maps public paths to explicit content types and locales', () => {
  assert.deepEqual(parsePublicPath('/', locales, 'ru'), { locale: 'ru', type: 'page', slug: 'home' });
  assert.deepEqual(parsePublicPath('/about', locales, 'ru'), { locale: 'ru', type: 'page', slug: 'about' });
  assert.deepEqual(parsePublicPath('/en/about', locales, 'ru'), { locale: 'en', type: 'page', slug: 'about' });
  assert.deepEqual(parsePublicPath('/blog', locales, 'ru'), { locale: 'ru', archive: true });
  assert.deepEqual(parsePublicPath('/en/blog/story', locales, 'ru'), {
    locale: 'en',
    type: 'post',
    slug: 'story',
  });
  assert.deepEqual(parsePublicPath('/de/about', locales, 'ru'), { notFound: true });
});

test('builds translation links from actual type, locale and slug', () => {
  assert.equal(publicPath({ type: 'page', locale: 'ru', slug: 'home' }, 'ru'), '/');
  assert.equal(publicPath({ type: 'page', locale: 'en', slug: 'start' }, 'ru'), '/en/start');
  assert.equal(publicPath({ type: 'post', locale: 'en', slug: 'a-post' }, 'ru'), '/en/blog/a-post');
});
