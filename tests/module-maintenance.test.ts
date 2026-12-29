import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { defineModule, type SiteConfig } from '../packages/module-kit/src/index.ts';
import { siteMigrationPlan } from '../scripts/migrate.ts';
import { MaintenanceUnavailable, prepareModuleSeed, runMaintenanceCommand } from '../scripts/lib/maintenance.ts';

const empty: SiteConfig = {
  name: 'Site', locales: ['fr', 'es'], defaultLocale: 'fr', modules: [],
  coreMigrations: [{ id: 'core-example', path: 'example.sql' }],
};

test('only active modules seed demo data in dependency order using the site context', async () => {
  const calls: string[] = [];
  const db = {};
  const catalog = defineModule({
    name: 'catalog', version: '1',
    maintenance: {
      async seed(context) {
        assert.equal(context.db, db);
        assert.equal(context.authorId, 42);
        assert.deepEqual(context.site, { name: 'Site', locales: ['fr', 'es'], defaultLocale: 'fr' });
        calls.push('catalog');
        return 'Added catalog';
      },
    },
  });
  const filter = defineModule({
    name: 'filter', version: '1', requires: ['catalog'],
    maintenance: { async seed() { calls.push('filter'); } },
  });
  assert.deepEqual(await prepareModuleSeed(empty)(db, 42), []);
  const modules = [filter, { name: 'no-demo', version: '1' }, catalog];
  const seed = prepareModuleSeed({ ...empty, modules });
  assert.deepEqual(calls, []);
  assert.deepEqual(await seed(db, 42), ['Added catalog']);
  assert.deepEqual(calls, ['catalog', 'filter']);
});

test('named maintenance only invokes the selected owner and never falls back to another module', async () => {
  const unused = () => assert.fail('Unexpected operation');
  const config = { ...empty, modules: [
    defineModule({
      name: 'filter', version: '1',
      maintenance: { commands: [{ name: 'data:check', async run({ site }, args) { return [site.name, ...args]; } }] },
    }),
    defineModule({
      name: 'catalog', version: '1',
      maintenance: { seed: unused, commands: [{ name: 'data:check', run: unused }] },
    }),
  ] };
  const url = 'postgres://localhost:1/unused';
  assert.deepEqual(await runMaintenanceCommand(config, 'filter', 'data:check', ['--dry-run'], url), ['Site', '--dry-run']);
  for (const [owner, name] of [['cms', 'forms:purge'], ['missing', 'data:check'], ['filter', 'seed'], ['filter', 'constructor']]) {
    await assert.rejects(runMaintenanceCommand(config, owner, name, [], 'invalid-url'), MaintenanceUnavailable);
  }
});

test('ambiguous and malformed commands fail before dispatch', async () => {
  const command = { name: 'data:check', async run() { assert.fail('Unexpected operation'); } };
  for (const commands of [[command, command], [{ ...command, name: '../task' }]]) {
    const config = { ...empty, modules: [{ name: 'catalog', version: '1', maintenance: { commands } }] };
    await assert.rejects(runMaintenanceCommand(config, 'catalog', commands[0].name, [], 'invalid-url'), /maintenance command/i);
  }
});

test('invalid JavaScript maintenance handlers are rejected during seed preparation', () => {
  for (const maintenance of [{ seed: 1 }, { commands: [{ name: 'data:check' }] }, { commands: [{ async run() {} }] }]) {
    const config = { ...empty, modules: [{ name: 'invalid', version: '1', maintenance }] } as unknown as SiteConfig;
    assert.throws(() => prepareModuleSeed(config), /maintenance/);
  }
});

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

test('source planning rejects task markers that alias SQL even for pre-service packages', () => {
  const module = { name: 'notes', version: '1', maintenance: {
    backfills: [{ id: 'notes-0000-init', version: 1, async run() { throw Error('unexpected task'); } }],
  } };
  for (const id of ['notes-0000-init', 'notes-0000-init-v1', 'notes-0000-init-v2']) {
    assert.throws(() => siteMigrationPlan({
      ...empty, modules: [{ ...module, migrations: [{ id, path: 'old.sql' }] }],
    }), /conflicts with SQL/);
  }
});
