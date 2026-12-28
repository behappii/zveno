import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { createCmsModule } from '../modules/cms/src/index.ts';

const site = { name: 'Site', locales: ['es', 'fr'], defaultLocale: 'fr' };

test('CMS seed checks the default locale and respects a reserved home path', async () => {
  const { seed } = createCmsModule().maintenance;
  assert.ok(seed);
  const queries: unknown[][] = [];
  const proxy = drizzle(async (sql, params) => {
    queries.push(params);
    return { rows: sql.includes('"redirects"') ? [['/']] : [] };
  });
  const tx = { select: proxy.select.bind(proxy), execute: async () => [{ namespace: 'test' }] };
  const db = { transaction: (work: (transaction: typeof tx) => Promise<boolean>) => work(tx) };
  assert.equal(await seed({ db, site, authorId: 7 }),
    'Seed entries: inserted 0, left untouched 1. Missing demo entries are restored; existing ones are never changed.');
  assert.ok(queries[0].includes('fr'));
  assert.ok(queries[1].includes('/'));
});

test('CMS validates the fixture against site locales before starting a transaction', async () => {
  const { seed } = createCmsModule().maintenance;
  assert.ok(seed);
  await assert.rejects(seed({ db: {}, site: { ...site, locales: ['es'] }, authorId: 7 }),
    /Invalid seed entry home:.*Неизвестный язык/s);
});

test('CMS registers the purge command with a safe default and explicit deletion', async () => {
  const command = createCmsModule().maintenance.commands?.find(({ name }) => name === 'forms:purge');
  assert.ok(command);
  let deletes = 0;
  const db = {
    $count: async () => 3,
    async execute() { deletes++; return [{ count: '2' }]; },
  };
  await assert.rejects(command.run({ db, site }, ['--apply', '--dry-run']), /Expected --dry-run or --apply/);
  for (const args of [[], ['--dry-run'], ['--apply']]) {
    const before = Date.now();
    const result = await command.run({ db, site }, args);
    assert.ok(result && typeof result === 'object' && 'cutoff' in result && typeof result.cutoff === 'string');
    const now = Date.parse(result.cutoff) + 90 * 24 * 60 * 60 * 1000;
    assert.ok(before <= now && now <= Date.now());
    const dryRun = !args.includes('--apply');
    assert.equal(deletes, dryRun ? 0 : 1);
    assert.deepEqual(result, { cutoff: result.cutoff, matched: dryRun ? 3 : 2, deleted: dryRun ? 0 : 2, dryRun });
  }
});
