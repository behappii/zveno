import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { defineModule, type SiteConfig } from '../packages/module-kit/src/index.ts';
import { siteMigrationPlan } from '../scripts/migrate.ts';

const empty: SiteConfig = {
  name: 'Site', locales: ['fr', 'es'], defaultLocale: 'fr', modules: [],
  coreMigrations: [{ id: 'core-example', path: 'example.sql' }],
};

test('a site without the CMS schedules only the maintenance declared by its active modules', async () => {
  assert.deepEqual(siteMigrationPlan(empty), { migrations: empty.coreMigrations, backfills: [] });
  const calls: unknown[] = [];
  const first = defineModule({
    name: 'catalog', version: '1', migrations: [{ id: 'catalog-initial', path: 'initial.sql' }],
    maintenance: { backfills: [{
      id: 'catalog-titles', version: 2,
      async run(tx, site) { calls.push([tx, site.locales, site.defaultLocale]); },
    }] },
  });
  const second = defineModule({
    name: 'filter', version: '1', requires: ['catalog'],
    maintenance: { backfills: [{ id: 'filter-index', version: 1, allowForce: true, async run() {} }] },
  });
  const { migrations, backfills } = siteMigrationPlan({ ...empty, modules: [second, first] });
  assert.deepEqual(migrations, [...empty.coreMigrations, ...first.migrations]);
  assert.deepEqual(backfills.map(({ id, version }) => [id, version]), [['catalog-titles', 2], ['filter-index', 1]]);
  assert.equal(backfills[1].allowForce, true);
  assert.deepEqual(calls, []);
  const tx = {} as Parameters<typeof backfills[number]['run']>[0];
  await backfills[0].run(tx);
  assert.deepEqual(calls, [[tx, ['fr', 'es'], 'fr']]);
});

test('a backfill must be prefixed by its owner', () => {
  const module = { name: 'catalog', version: '1', maintenance: {
    backfills: [{ id: 'cms-search-index', version: 1, async run() {} }],
  } };
  assert.throws(() => siteMigrationPlan({ ...empty, modules: [module] }), /catalog/);
});

test('CMS keeps the localized settings marker and only opts search into explicit recovery', () => {
  const { backfills } = siteMigrationPlan({ ...empty, modules: [createCmsModule()] });
  assert.deepEqual(backfills.map(({ id, version, allowForce }) => [id, version, Boolean(allowForce)]), [
    ['cms-localized-settings', 1, false],
    ['cms-search-index', 1, true],
  ]);
});
