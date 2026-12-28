import assert from 'node:assert/strict';
import test from 'node:test';
import { contentSection } from '../modules/cms/admin/lib/sections.ts';

test('CMS uses the configured type throughout the list and editor for additional types', () => {
  const types = [{ name: 'product', label: 'Товар' }];
  const base = '/admin/cms/content/product';
  for (const pathname of [base, `${base}/`, `${base}/new`, `${base}/42`]) {
    const section = contentSection(pathname, types);
    assert.equal(section.type, 'product', pathname);
    assert.equal(section.base, base, pathname);
    assert.equal(section.title, 'Товар', pathname);
  }
  assert.equal(contentSection('/admin/cms/content/customer-story/new').type, 'customer-story');
});

test('CMS preserves the existing section names and admin paths for pages and posts', () => {
  const types = [{ name: 'page', label: 'Иная страница' }, { name: 'post', label: 'Иная запись' }];
  for (const [type, base, title] of [
    ['page', '/admin/cms/pages', 'Страницы'],
    ['post', '/admin/cms/entries', 'Записи'],
  ]) {
    for (const pathname of [base, `${base}/new`, `${base}/42`]) {
      const section = contentSection(pathname, types);
      assert.equal(section.type, type, pathname);
      assert.equal(section.base, base, pathname);
      assert.equal(section.title, title, pathname);
    }
  }
});
