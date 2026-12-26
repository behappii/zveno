import assert from 'node:assert/strict';
import test from 'node:test';
import { postNavigation, renderBlogArchive } from '../modules/cms/src/public/blog.ts';
import type { PublishedSeoEntry } from '../modules/cms/src/seo/types.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';

const posts: PublishedSeoEntry[] = ['new', 'middle', 'old'].map((slug, id) => ({
  id: id + 1, title: slug.toUpperCase(), slug, locale: 'fr', type: 'post', status: 'published',
  translationGroup: slug, blocks: [], data: { excerpt: slug }, seo: { noindex: false }, publishedRevisionAt: new Date(),
}));
const store = {
  async all(locale: string, type: string) {
    return posts.filter((post) => post.locale === locale && post.type === type);
  },
  async translationLocales() {
    return [
      { group: 'old', locale: 'fr' }, { group: 'middle', locale: 'fr' },
      { group: 'new', locale: 'fr' }, { group: 'middle', locale: 'en' },
    ];
  },
};

test('the blog archive uses the requested locale and shows the published languages of each post', async () => {
  const props: TemplateProps = {
    entry: null, locale: 'fr', site: { name: 'Site', locales: ['en', 'fr'], defaultLocale: 'en' },
    settings: {}, assetBase: '/theme',
  };
  const result = await renderBlogArchive(props, {
    assetBase: props.assetBase,
    render(template, input) {
      const { entries, translations } = input as TemplateProps;
      assert.equal(template, 'cms/archive');
      assert.deepEqual(translations?.map(({ href }) => href), ['/blog', '/fr/blog']);
      assert.deepEqual(entries?.map(({ data }) => data), [
        { excerpt: 'new', availableLocales: ['FR'] },
        { excerpt: 'middle', availableLocales: ['EN', 'FR'] },
        { excerpt: 'old', availableLocales: ['FR'] },
      ]);
      return { head: '', body: 'Archive' };
    },
  }, store);
  assert.equal(result.body, 'Archive');
});

test('neighbours use the published order and localized URLs, without linking pages or missing posts', async () => {
  assert.deepEqual(await postNavigation(posts[1], store, 'en'), {
    previous: { title: 'OLD', href: '/fr/blog/old' },
    next: { title: 'NEW', href: '/fr/blog/new' },
  });
  assert.equal((await postNavigation(posts[0], store, 'fr'))?.previous?.href, '/blog/middle');
  assert.equal((await postNavigation(posts[0], store, 'fr'))?.next, undefined);
  assert.equal((await postNavigation(posts[2], store, 'en'))?.previous, undefined);
  assert.equal(await postNavigation({ ...posts[1], type: 'page' }, store, 'en'), undefined);
  assert.equal(await postNavigation({ ...posts[1], slug: 'removed' }, store, 'en'), undefined);
});
