import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '@zveno/kernel';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { createCmsModule, editorial, parsePublicPath, publicPath, type ContentTypeDefinition } from '@zveno/cms';
import { withBuilder } from '@zveno/builder';
import { siteUsersModule } from '@zveno/site-users';
import { isCanonicalContentPath, resolvePublishedRedirect } from '../modules/cms/src/redirects/resolve.ts';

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

const product = { name: 'product', label: 'Товар', fields: [], path: '/products/:slug' };
const note = { name: 'note', label: 'Заметка', fields: [] };
const routes = [...editorial.contentTypes, product, note];
function cmsWith(...types: ContentTypeDefinition[]) {
  return createCmsModule({ entryExtension: { ...editorial, contentTypes: [...editorial.contentTypes, ...types] } });
}

test('custom entries round-trip alongside page and post, including home and translated slugs', () => {
  for (const locale of locales) {
    for (const slug of ['shared', 'home']) {
      const prefix = locale === 'en' ? '' : '/ru';
      for (const [type, relative] of [
        ['page', slug === 'home' ? '/' : '/' + slug], ['post', '/blog/' + slug],
        ['product', '/products/' + slug], ['note', '/note/' + slug],
      ]) {
        const entry = { type, locale, slug };
        const path = publicPath(entry, 'ru', routes);
        assert.equal(path, (locale === 'ru' ? '' : '/' + locale) + relative);
        assert.deepEqual(parsePublicPath(path, locales, 'ru', routes), entry);
        assert.equal(publicPath(entry, 'en', routes), prefix + relative);
      }
    }
  }
  assert.deepEqual(parsePublicPath('/products', locales, 'ru', routes), { locale: 'ru', type: 'page', slug: 'products' });
  assert.deepEqual(parsePublicPath('/products/shared', locales, 'ru'), { notFound: true });
  assert.deepEqual(parsePublicPath('/de/products/shared', locales, 'ru', routes), { notFound: true });
});

test('rejects duplicate names, ambiguous paths, service namespaces and locale overrides', () => {
  for (const path of ['/blog/:slug', '/tag/:slug', '/admin/:slug', '/search/:slug', '/en/:slug',
    '/products/:id', '/products/:slug/', '/two/parts/:slug', '//site/:slug', '/%3A/:slug', '/:slug']) {
    assert.throws(() => new ModuleRegistry([cmsWith({ ...product, path })], locales), /route|path|prefix/i, path);
  }
  assert.throws(() => cmsWith(product, product), /duplicate/i);
  assert.throws(() => cmsWith(product, { ...note, path: product.path }), /duplicate|conflict/i);
  assert.throws(() => cmsWith({ ...product, name: 'page' }), /duplicate|page/i);
  assert.throws(() => cmsWith({ ...product, name: 'bad/name' }), /name/i);
  assert.throws(() => createCmsModule({ entryExtension: { ...editorial,
    contentTypes: [{ ...product, name: 'post' }] } }), /post/i);
  assert.throws(() => new ModuleRegistry([cmsWith(product)], ['ru', 'products']), /products/);
});

test('reserved kernel paths cannot be used as locale prefixes', () => {
  for (const locale of ['admin', 'api', 'themes', 'media']) {
    assert.throws(() => new ModuleRegistry([cmsWith(product)], ['ru', locale]), new RegExp(locale));
  }
});

test('disabling taxonomy archives does not turn reserved namespaces into locale prefixes', () => {
  const cms = createCmsModule({ entryExtension: { ...editorial, taxonomies: [], contentTypes: [product] } });
  for (const locale of ['category', 'tag']) {
    assert.throws(() => new ModuleRegistry([cms], ['ru', locale]), new RegExp(locale));
  }
});

test('the registry detects conflicting module declarations before any hooks run', async () => {
  const cms = cmsWith(product);
  let ran = false;
  const catalog = { name: 'catalog', version: '1', publicPrefixes: ['products'] };
  for (const modules of [[cms, catalog], [catalog, cms]]) {
    await assert.rejects(createApp({ name: 'demo', locales, defaultLocale: 'ru', modules, coreMigrations: [] },
      { configureServer: () => { ran = true; } }), /products/);
  }
  assert.throws(() => new ModuleRegistry([{ ...catalog, publicPrefixes: 'products' as unknown as string[] }]), /prefix/i);
  assert.throws(() => new ModuleRegistry([{ ...catalog, publicPrefixes: ['media'] }]), /media/);
  assert.throws(() => new ModuleRegistry([siteUsersModule, cmsWith({ ...product, path: '/account/:slug' })]), /account/);
  const target = { name: 'detail', label: 'товар', path: '/products/:slug',
    async samples() { return []; }, async resolve() { return null; } };
  const owners = withBuilder([cms, { ...catalog, publicPrefixes: [], builder: { targets: [target] } }]);
  assert.throws(() => new ModuleRegistry(owners, locales), /products/);
  assert.equal(ran, false);
});

test('composition checks see the dependency order and must finish synchronously', () => {
  const calls: string[] = [];
  new ModuleRegistry([{
    name: 'catalog', version: '1', requires: ['products'],
    validateComposition(site) {
      assert.deepEqual(site.locales, locales);
      calls.push(...site.modules.map(module => module.name));
    },
  }, { name: 'products', version: '1' }], locales);
  assert.deepEqual(calls, ['products', 'catalog']);
  assert.throws(() => new ModuleRegistry([{
    name: 'delayed', version: '1',
    // @ts-expect-error A JavaScript module can still supply an asynchronous validator.
    async validateComposition() {},
  }], locales), /delayed.*synchronous/);
});

test('custom redirect paths must be canonical and stay in the same type and locale', () => {
  const config = { locales, defaultLocale: 'ru', routes };
  const target = { id: 8, type: 'product', locale: 'en', slug: 'new', publishedSlug: 'new', status: 'published' };
  const redirect = { entryId: 8, fromPath: '/en/products/old', toPath: '/en/products/new', code: 301 };
  assert.deepEqual(resolvePublishedRedirect(redirect, target, false, config), { location: redirect.toPath, code: 301 });
  for (const fromPath of ['/en/old', '/en/blog/old', '/products/old', '/en/note/old']) {
    assert.equal(resolvePublishedRedirect({ ...redirect, fromPath }, target, false, config), null);
  }
  for (const path of ['/en/products/a%2Fb', '/en/products//old', '/ru/products/old', '/products/old?q=1']) {
    assert.equal(isCanonicalContentPath(path, config), false);
  }
});
