import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { testSchema } from './helpers/database.ts';

const source = fileURLToPath(new URL('../', import.meta.url));
const postgresOnly = { skip: process.env.TEST_CMS_DB !== '1' };
const siteName = 'Maintenance fixture';

function bun(cwd: string, url: string, ...args: string[]) {
  const result = spawnSync(process.execPath, ['--no-env-file', ...args], {
    cwd,
    env: {
      PATH: [dirname(process.execPath), process.env.PATH].filter(Boolean).join(delimiter),
      NODE_ENV: 'development',
      DATABASE_URL: url,
    },
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout.replaceAll(url, '[DATABASE_URL]'),
    stderr: result.stderr.replaceAll(url, '[DATABASE_URL]'),
  };
}

async function siteFixture(t: TestContext, cms: boolean) {
  const schema = await testSchema(t);
  const temp = await mkdtemp(join(tmpdir(), 'zveno-maintenance-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, 'site');
  const created = bun(source, schema.url, 'scripts/cms.mjs', 'create-site', root);
  assert.equal(created.status, 0, created.stderr);
  await symlink(join(source, 'node_modules'), join(root, 'node_modules'), 'dir');
  await writeFile(join(root, 'site.config.ts'), `
import { coreMigrations } from './packages/db/src/core-migrations.ts';
import { defineSiteConfig } from './packages/module-kit/src/index.ts';
${cms ? "import { createCmsModule } from './modules/cms/src/index.ts';" : ''}

export const siteConfig = defineSiteConfig({
  name: ${JSON.stringify(siteName)},
  locales: ['de', 'fr'],
  defaultLocale: 'de',
  coreMigrations,
  modules: [${cms ? 'createCmsModule()' : ''}],
});
`);

  function run(...args: string[]) {
    const result = bun(root, schema.url, 'run', ...args);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return result.stdout;
  }

  run('db:migrate');
  return { ...schema, root, run };
}

test('invalid module declarations block seeding before any account or settings write', postgresOnly, async (t) => {
  const { root, url, client } = await siteFixture(t, false);
  await writeFile(join(root, 'site.config.ts'), `
export const siteConfig = {
  name: 'Invalid site', locales: ['de'], defaultLocale: 'de', coreMigrations: [],
  modules: [{ name: 'catalog', version: '1', requires: ['missing'] }],
};
`);
  const result = bun(root, url, 'run', 'db:seed');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing module dependency/);
  assert.equal((await client`SELECT id FROM users`).length, 0);
  assert.equal((await client`SELECT id FROM settings`).length, 0);
});

test('dev seed with CMS uses site locales and preserves edited entries and settings on repeat', postgresOnly, async (t) => {
  const { root, run, client } = await siteFixture(t, true);
  run('db:seed');
  const [home] = await client<{ id: number; locale: string; published_revision_id: number | null }[]>`
    SELECT id, locale, published_revision_id FROM entries WHERE type = 'page' AND slug = 'home'`;
  assert.equal(home?.locale, 'de');
  assert.ok(home.published_revision_id);
  const entryLocales = await client`SELECT DISTINCT locale FROM entries ORDER BY locale`;
  assert.deepEqual([...entryLocales], [{ locale: 'de' }]);

  await client`UPDATE entries SET slug = 'edited-home', title = 'Edited homepage' WHERE id = ${home.id}`;
  await client`UPDATE settings SET value = '"Edited site"'::jsonb WHERE key = 'site.name' AND locale = 'de'`;
  const entries = () => client`
    SELECT *, xmin::text AS transaction_id FROM entries ORDER BY id`;
  const revisions = () => client`SELECT * FROM revisions ORDER BY id`;
  const entriesBefore = await entries();
  const revisionsBefore = await revisions();

  await rm(join(root, 'cms.config.ts'));
  run('db:seed');
  assert.deepEqual(await entries(), entriesBefore);
  assert.deepEqual(await revisions(), revisionsBefore);
  const settings = await client`SELECT locale, value FROM settings WHERE key = 'site.name' ORDER BY locale`;
  assert.deepEqual([...settings], [
    { locale: 'de', value: 'Edited site' },
    { locale: 'fr', value: siteName },
  ]);
});

test('dev seed without CMS only writes core data and keeps saved settings on repeat', postgresOnly, async (t) => {
  const { root, run, client } = await siteFixture(t, false);
  run('db:seed');
  const users = () => client`SELECT id, email, role FROM users ORDER BY email`;
  const seededUsers = await users();
  assert.deepEqual(seededUsers.map(({ email, role }) => ({ email, role })), [
    { email: 'admin@zveno.local', role: 'admin' },
    { email: 'author@zveno.local', role: 'author' },
    { email: 'dev@zveno.local', role: 'admin' },
    { email: 'editor@zveno.local', role: 'editor' },
  ]);
  await client`UPDATE settings SET value = '"Edited site"'::jsonb WHERE key = 'site.name' AND locale = 'de'`;
  await client`UPDATE users SET role = 'author' WHERE email = 'dev@zveno.local'`;
  const editedUsers = await users();

  await rm(join(root, 'cms.config.ts'));
  await rm(join(root, 'modules/cms'), { recursive: true });
  run('db:seed');
  assert.deepEqual(await users(), editedUsers);
  const settings = await client`SELECT locale, value FROM settings WHERE key = 'site.name' ORDER BY locale`;
  assert.deepEqual([...settings], [
    { locale: 'de', value: 'Edited site' },
    { locale: 'fr', value: siteName },
  ]);
  const [cmsTables] = await client`
    SELECT to_regclass('entries') AS entries, to_regclass('form_submissions') AS submissions`;
  assert.deepEqual(cmsTables, { entries: null, submissions: null });
});

test('forms:purge and the named maintenance command require --apply to delete expired submissions', postgresOnly, async (t) => {
  const { root, run, client } = await siteFixture(t, true);
  await rm(join(root, 'cms.config.ts'));
  await client`
    INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash, created_at)
    VALUES ('contact', 'de', 'Expired', 'expired@example.test', 'Example', repeat('a', 64), now() - interval '100 days'),
           ('contact', 'de', 'Recent', 'recent@example.test', 'Example', repeat('b', 64), now() - interval '10 days')`;
  const remaining = async () => [...await client`SELECT name FROM form_submissions ORDER BY name`];
  for (const command of [
    ['forms:purge'],
    ['cms', 'maintenance', 'cms', 'forms:purge', '--dry-run'],
  ]) {
    const { cutoff, ...counts } = JSON.parse(run(...command));
    assert.equal(new Date(cutoff).toISOString(), cutoff);
    assert.deepEqual(counts, { matched: 1, deleted: 0, dryRun: true });
    assert.deepEqual(await remaining(), [{ name: 'Expired' }, { name: 'Recent' }]);
  }

  const { cutoff, ...counts } = JSON.parse(run('forms:purge', '--apply'));
  assert.equal(new Date(cutoff).toISOString(), cutoff);
  assert.deepEqual(counts, { matched: 1, deleted: 1, dryRun: false });
  assert.deepEqual(await remaining(), [{ name: 'Recent' }]);
});

test('forms:purge reports unavailable when CMS is disabled', postgresOnly, async (t) => {
  const { root, url } = await siteFixture(t, false);
  await rm(join(root, 'cms.config.ts'));
  for (const command of [
    ['forms:purge', '--dry-run'],
    ['cms', 'maintenance', 'cms', 'forms:purge', '--apply'],
  ]) {
    const result = bun(root, url, 'run', ...command);
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.ok(result.stdout, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { status: 'unavailable', module: 'cms', command: 'forms:purge' });
  }
});
