import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const unreachable = 'postgres://127.0.0.1:1/unreachable';

function run(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, ['--no-env-file', ...args], {
    env: { PATH: process.env.PATH, DATABASE_URL: unreachable, ...env },
    encoding: 'utf8', timeout: 15_000,
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

for (const suite of ['auth', 'media', 'builder', 'cms']) {
  test(`${suite} integration tests refuse to fall back to DATABASE_URL`, () => {
    const file = suite === 'cms' ? 'cms-full' : suite;
    const result = run(['test', '--isolate', '--bail', `tests/${file}-db.test.ts`], {
      [`TEST_${suite.toUpperCase()}_DB`]: '1',
      TEST_DATABASE_URL: '',
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /TEST_DATABASE_URL/, result.output);
    assert.doesNotMatch(result.output, /ECONNREFUSED|connect EPERM/);
  });
}

test('db:reset rejects unsafe targets and missing confirmation before connecting', () => {
  const schema = 'zveno_dev_local';
  const confirm = `--confirm=${schema}`;
  const url = `${unreachable}?search_path=${schema}`;
  const cases: [string, string, string[], RegExp][] = [
    ['production', url, [confirm], /NODE_ENV/],
    ['', url, [confirm], /NODE_ENV/],
    ['development', '', [confirm], /DEV_DATABASE_URL/],
    ['development', unreachable, [confirm], /search_path/],
    ['development', `${unreachable}?search_path=public`, ['--confirm=public'], /search_path/],
    ['development', `${url},public`, [confirm], /search_path/],
    ['development', `${url}&search_path=public`, [confirm], /search_path/],
    ['development', `${url}&options=-csearch_path=public`, [confirm], /search_path/],
    ['development', url, [], /--confirm/],
    ['development', url, ['--confirm=zveno_dev_other'], /--confirm/],
    ['development', url, [confirm, '--force'], /--confirm/],
  ];
  for (const [mode, target, args, expected] of cases) {
    const result = run(['scripts/reset.ts', ...args], { NODE_ENV: mode, DEV_DATABASE_URL: target });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected, result.output);
    assert.doesNotMatch(result.output, /ECONNREFUSED|connect EPERM/);
  }
});

test('db:reset preserves external dependencies and permits a fresh site migration', {
  skip: process.env.TEST_RESET_DB !== '1',
}, async (t) => {
  const { testSchema } = await import('./helpers/database.ts');
  const { client, schema, url } = await testSchema(t, 'zveno_dev');
  const neighbor = await testSchema(t);
  const migrate = () => {
    const result = run(['scripts/migrate.ts'], { DATABASE_URL: url });
    assert.equal(result.status, 0, result.output);
  };
  const reset = () => run(['scripts/reset.ts', `--confirm=${schema}`], {
    NODE_ENV: 'development', DEV_DATABASE_URL: url,
  });
  const tables = async () => (await client`
    SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = ${schema} ORDER BY tablename
  `).map((row) => row.tablename);
  const journal = async () => (await client`
    SELECT id, applied_at FROM _zveno_migrations ORDER BY id
  `).map(({ id, applied_at }) => ({ id, applied_at }));

  migrate();
  const initial = await tables();
  assert.ok(initial.includes('request_rate_limits') && initial.includes('form_submissions'));
  await neighbor.client`CREATE TABLE users (id integer)`;
  await neighbor.client`INSERT INTO users VALUES (42)`;
  await neighbor.client`CREATE VIEW dependent AS SELECT id FROM ${neighbor.client(schema)}.users`;
  assert.equal(reset().status, 1);
  assert.deepEqual(await tables(), initial);
  await neighbor.client`DROP VIEW dependent`;
  await neighbor.client`CREATE VIEW update_status AS SELECT id FROM ${neighbor.client(schema)}.extension_operation_status`;
  assert.equal(reset().status, 1);
  assert.deepEqual(await tables(), initial);
  await neighbor.client`DROP VIEW update_status`;

  await client`CREATE TABLE events (id integer) PARTITION BY LIST (id)`;
  await neighbor.client`CREATE TABLE events_local PARTITION OF ${neighbor.client(schema)}.events FOR VALUES IN (42)`;
  await client`INSERT INTO events VALUES (42)`;
  const partitioned = reset();
  assert.equal(partitioned.status, 1, partitioned.output);
  assert.match(partitioned.output, /partition/i);
  assert.equal((await neighbor.client`SELECT id FROM events_local`)[0].id, 42);
  await neighbor.client`DROP TABLE events_local`;
  await client`DROP TABLE events`;

  await neighbor.client`CREATE TABLE events (id integer) PARTITION BY LIST (id)`;
  await client`CREATE TABLE events_local PARTITION OF ${client(neighbor.schema)}.events FOR VALUES IN (43)`;
  await neighbor.client`INSERT INTO events VALUES (43)`;
  assert.equal(reset().status, 1);
  assert.equal((await client`SELECT id FROM events_local`)[0].id, 43);
  await client`DROP TABLE events_local`;
  await neighbor.client`DROP TABLE events`;

  const result = reset();
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(await tables(), []);
  migrate();
  assert.deepEqual(await tables(), initial);
  const restored = await journal();
  assert.ok(restored.length > 0);
  migrate();
  assert.deepEqual(await journal(), restored);
  assert.equal((await neighbor.client`SELECT id FROM users`)[0].id, 42);
});
