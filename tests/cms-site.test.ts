import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { createSiteService } from '../modules/cms/src/site/service.ts';
import { PostgresSiteEntryReader } from '../modules/cms/src/site/store-postgres.ts';
import type { MenuItem, SiteValues } from '../modules/cms/src/site/types.ts';
import type { Database } from '../packages/db/src/index.ts';

const values: SiteValues = {
  'site.name': 'Site', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '',
};

function entryLink(entryId: number, id = `entry-${entryId}`): MenuItem {
  return { id, label: id, target: { kind: 'entry', entryId } };
}

function urlLink(href: string, id = 'url'): MenuItem {
  return { id, label: id, target: { kind: 'url', href } };
}

function fixture(stored: Record<string, unknown> = {}, rows: unknown[][] = []) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const writes: { values: Record<string, unknown>; locale: string }[] = [];
  const db = drizzle(async (sql, params) => {
    queries.push({ sql, params });
    return { rows: rows.filter(([id]) => params.includes(id)) };
  });
  const service = createSiteService({
    settings: {
      async getMany(_keys, locale) {
        assert.equal(locale, 'fr');
        return stored;
      },
      async setMany(values, locale) { writes.push({ values, locale }); },
    },
    entries: new PostgresSiteEntryReader(db as unknown as Database, ['page', 'post']),
    locales: ['en', 'fr'], defaultLocale: 'en',
  });
  return { service, queries, writes };
}

for (const count of [0, 20, 100]) {
  test(`reading menus with ${count} entry links uses at most one SQL query`, async () => {
    const ids = Array.from({ length: count }, (_, index) => index + 1);
    const links = ids.map((id) => entryLink(id));
    const { service, queries } = fixture({
      'cms.menu.header': links.slice(0, count / 2),
      'cms.menu.footer': links.slice(count / 2),
    });

    await service.resolve('fr');

    assert.equal(queries.length, count === 0 ? 0 : 1);
    if (count > 0) {
      const { sql, params } = queries[0];
      assert.deepEqual(params.filter((param) => typeof param === 'number'), ids);
      assert.match(sql, /"revisions"\."snapshot"\s*->>\s*'slug'/);
      assert.match(sql, /"revisions"\."id" = "entries"\."published_revision_id"/);
      assert.match(sql, /"revisions"\."entry_id" = "entries"\."id"/);
      assert.match(sql, /"entries"\."status" = \$\d+/);
      assert.match(sql, /"entries"\."locale" = \$\d+/);
      assert.match(sql, /"entries"\."type" in \(/);
      assert.doesNotMatch(sql, /"snapshot"\s*(,|from)|"entries"\."(data|blocks|slug|title|seo)"/i);
      for (const param of ['fr', 'page', 'post', 'published']) assert.ok(params.includes(param));
    }
  });
}

test('one lookup resolves distinct entries in menu order and reads legacy settings', async () => {
  const { service, queries } = fixture({
    'site.name': { value: 'Site' },
    'cms.menu.header': [entryLink(8, 'post'), urlLink('/fr/contact'), entryLink(3, 'home'), entryLink(50, 'draft')],
    'cms.menu.footer': [entryLink(8, 'post-again'), urlLink('//example.test', 'unsafe'), entryLink(3, 'home-again')],
  }, [[3, 'fr', 'page', 'home'], [8, 'fr', 'post', 'published-post']]);

  const stored = await service.get('fr');
  assert.equal(queries.length, 0);
  assert.equal(stored.menus.header.length, 4);
  assert.equal(stored.menus.footer.length, 2);
  const resolved = await service.resolve('fr');
  assert.equal(queries.length, 1);
  assert.deepEqual(resolved, {
    values,
    menus: {
      header: [
        { label: 'post', href: '/fr/blog/published-post' }, { label: 'url', href: '/fr/contact' },
        { label: 'home', href: '/fr/' },
      ],
      footer: [{ label: 'post-again', href: '/fr/blog/published-post' }, { label: 'home-again', href: '/fr/' }],
    },
  });
  assert.deepEqual(queries[0].params.filter((param) => typeof param === 'number'), [8, 3, 50]);
});

test('reading and saving URL-only menus skips entry lookups', async () => {
  const header = [urlLink('https://example.test')];
  const { service, queries, writes } = fixture({ 'cms.menu.header': header });

  assert.deepEqual((await service.resolve('fr')).menus, {
    header: [{ label: 'url', href: 'https://example.test' }], footer: [],
  });
  await service.set('fr', { values, menus: { header, footer: [] } });
  await assert.rejects(() => service.set('fr', { values, menus: { header: [urlLink('javascript:alert(1)')], footer: [] } }), { status: 422 });

  assert.equal(queries.length, 0);
  assert.deepEqual(writes, [{ values: { ...values, 'cms.menu.header': header, 'cms.menu.footer': [] }, locale: 'fr' }]);
});

test('saving validates all distinct entry IDs with one query and allows drafts', async () => {
  const { service, queries, writes } = fixture({}, [[3, 'fr'], [8, 'fr']]);
  const header = [entryLink(8), entryLink(3)];
  const footer = [entryLink(8, 'repeat')];
  const input = { values, menus: { header, footer } };

  assert.deepEqual(await service.set('fr', input), input);
  assert.equal(queries.length, 1);
  const { sql, params } = queries[0];
  assert.deepEqual(params.filter((param) => typeof param === 'number'), [8, 3]);
  assert.match(sql, /"entries"\."locale" = \$\d+/);
  assert.match(sql, /"entries"\."type" in \(/);
  assert.doesNotMatch(sql, /status|revisions/);
  for (const param of ['fr', 'page', 'post']) assert.ok(params.includes(param));
  assert.deepEqual(writes, [{ values: { ...values, 'cms.menu.header': header, 'cms.menu.footer': footer }, locale: 'fr' }]);
});

test('saving writes nothing when any menu entry is unavailable in the requested locale', async () => {
  const { service, queries, writes } = fixture({}, [[3, 'fr']]);
  await assert.rejects(() => service.set('fr', { values, menus: { header: [entryLink(3)], footer: [entryLink(8)] } }), {
    status: 422, code: 'validation_failed',
  });

  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params.filter((param) => typeof param === 'number'), [3, 8]);
  assert.deepEqual(writes, []);
});

test('menu-only writes validate the locale, link targets and entry IDs before saving menu keys', async () => {
  const { service, writes } = fixture({}, [[3, 'fr']]);
  const menu = (item: MenuItem) => ({ menus: { header: [item], footer: [] } });
  await assert.rejects(() => service.setMenus('de', menu(entryLink(3))), { status: 404 });
  await assert.rejects(() => service.setMenus('fr', menu(urlLink('javascript:alert(1)'))), { status: 422 });
  await assert.rejects(() => service.setMenus('fr', menu(entryLink(8))), { status: 422 });
  await service.setMenus('fr', menu(entryLink(3)));
  assert.deepEqual(writes, [{
    values: { 'cms.menu.header': [entryLink(3)], 'cms.menu.footer': [] }, locale: 'fr',
  }]);
});
