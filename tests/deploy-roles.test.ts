import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const available = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
const secret = () => randomBytes(32).toString('hex');
const image = process.env.TEST_DEPLOY_IMAGE;
const emptyImage = process.env.TEST_DEPLOY_EMPTY_IMAGE;

function fixture(appImage = image) {
  const project = 'zveno-roles-' + randomUUID();
  const env = {
    HOME: process.env.HOME, PATH: process.env.PATH, ZVENO_IMAGE: appImage || 'zveno:base',
    PUBLIC_ORIGIN: 'https://test.example', REQUEST_TOKEN_SECRET: secret(), STORAGE: 'disk',
    POSTGRES_PASSWORD: secret(), ZVENO_OWNER_PASSWORD: secret(), ZVENO_APP_PASSWORD: secret(),
    ZVENO_HTTP_PORT: '0',
  };
  function run(args: string[], input?: string) {
    return spawnSync('docker', [
      'compose', '--env-file', '/dev/null', '-p', project, '-f', 'compose.deploy.yml', ...args,
    ], { env, input, encoding: 'utf8', timeout: 90000 });
  }
  function compose(args: string[], input?: string) {
    const result = run(args, input);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  }
  return { env, run, compose };
}

test('deployment keeps database administration out of the web container', { skip: !available }, () => {
  const { env, compose, run } = fixture();
  const config = () => JSON.parse(compose(['--profile', 'ops', 'config', '--format', 'json'])).services;
  const { app, postgres, operator, bootstrap } = config();
  assert.match(app.healthcheck.test.join(' '), /\/api\/ready/);
  assert.equal(app.environment.DATABASE_URL, 'postgres://zveno_app@postgres:5432/zveno');
  assert.equal(app.environment.PGPASSWORD, env.ZVENO_APP_PASSWORD);
  assert.equal(app.environment.THEME_CODE_INSTALL, '0');
  assert.equal(app.environment.THEME_PIN, '');
  Object.assign(env, { THEME_PIN: 'builtin' });
  assert.equal(config().app.environment.THEME_PIN, 'builtin');
  Object.assign(env, { THEME_PIN: '', THEME_CODE_INSTALL: '1' });
  assert.equal(config().app.environment.THEME_CODE_INSTALL, '1');
  assert.equal(operator.environment.DATABASE_URL, 'postgres://zveno_owner@postgres:5432/zveno');
  assert.equal(operator.environment.PGPASSWORD, env.ZVENO_OWNER_PASSWORD);
  assert.equal(operator.environment.ZVENO_DEPLOY_GRANTS, '1');
  assert.equal(bootstrap.environment.PGPASSWORD, env.POSTGRES_PASSWORD);
  assert.deepEqual(operator.profiles, ['ops']);
  assert.deepEqual(bootstrap.profiles, ['ops']);
  assert.equal(postgres.ports, undefined);
  assert.ok(!JSON.stringify(app).includes(env.POSTGRES_PASSWORD));
  assert.ok(!JSON.stringify(app).includes(env.ZVENO_OWNER_PASSWORD));
  assert.ok(!JSON.stringify(operator).includes(env.POSTGRES_PASSWORD));
  for (const key of ['ZVENO_APP_PASSWORD', 'ZVENO_OWNER_PASSWORD'] as const) {
    const previous = env[key];
    env[key] = '';
    const invalid = run(['--profile', 'ops', 'config', '--quiet']);
    assert.notEqual(invalid.status, 0);
    assert.ok(invalid.stderr.includes(key));
    env[key] = previous;
  }
});

test('Empty runs without modules and regains readiness after a PostgreSQL restart', { skip: !emptyImage }, async t => {
  const { compose } = fixture(emptyImage);
  t.after(() => { compose(['--profile', 'ops', 'down', '-v']); });
  compose(['up', '-d', '--wait', 'postgres']);
  compose(['run', '--rm', '-T', 'bootstrap']);
  compose(['run', '--rm', '-T', 'operator', 'bun', 'run', 'cms', 'migrate']);
  compose(['up', '-d', '--wait', '--wait-timeout', '45', 'app']);
  compose(['exec', '-T', 'app', 'sh', '-ec',
    'test ! -e modules && test ! -e packages/theme-default && test ! -e builtin/default && test ! -e cms.config.ts']);
  const origin = 'http://' + compose(['port', 'app', '3000']);
  const started = () => compose(['exec', '-T', 'app', 'cut', '-d', ' ', '-f', '22', '/proc/1/stat']);
  const startTime = started();
  const get = (path: string) => fetch(origin + path, { signal: AbortSignal.timeout(3_000) });
  const health = async () => {
    const response = await get('/api/health');
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).modules, []);
  };
  await health();
  assert.equal((await get('/api/ready')).status, 200);
  assert.equal((await get('/admin')).status, 200);
  assert.equal((await get('/')).status, 404);
  compose(['stop', 'postgres']);
  assert.equal((await get('/api/ready')).status, 503);
  await health();
  compose(['up', '-d', '--wait', 'postgres']);
  const deadline = Date.now() + 15_000;
  while ((await get('/api/ready')).status !== 200) {
    assert.ok(Date.now() < deadline, 'Empty did not recover after PostgreSQL restarted');
    await delay(250);
  }
  assert.equal(started(), startTime, 'The app must recover without restarting');
  await health();
});

for (const legacy of [false, true]) {
  test(`deployed roles on a ${legacy ? 'legacy' : 'fresh'} PostgreSQL volume`, { skip: !image }, async (t) => {
    const { env, compose, run } = fixture();
    const sql = (role: string) => ['exec', '-T', 'postgres', 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', role, '-d', 'zveno'];
    const query = (role: string, input: string) => compose(sql(role), input);
    const bootstrap = ['run', '--rm', '-T', 'bootstrap'];
    const migrate = ['run', '--rm', '-T', 'operator', 'bun', 'run', 'cms', 'migrate'];
    t.after(() => { compose(['--profile', 'ops', 'down', '-v']); });
    compose(['up', '-d', '--wait', 'postgres']);
    if (legacy) {
      query('zveno', 'CREATE TABLE previous (id serial PRIMARY KEY, title text); INSERT INTO previous (title) VALUES (\'saved\');');
    }
    const appPassword = env.ZVENO_APP_PASSWORD;
    env.ZVENO_APP_PASSWORD = env.POSTGRES_PASSWORD;
    assert.notEqual(run(bootstrap).status, 0);
    env.ZVENO_APP_PASSWORD = appPassword;
    // Older volumes can log fast statements independently of log_statement.
    const tracing = 'PGOPTIONS=-c log_min_duration_statement=0 -c log_min_duration_sample=0 -c log_transaction_sample_rate=1';
    compose(['run', '--rm', '-T', '-e', tracing, 'bootstrap']);
    const diagnostics = compose(['logs', '--no-log-prefix', 'postgres']);
    assert.ok(diagnostics.includes('duration:'), 'Expected statement timing to be enabled');
    for (const password of [env.POSTGRES_PASSWORD, env.ZVENO_OWNER_PASSWORD, env.ZVENO_APP_PASSWORD]) {
      assert.equal(diagnostics.includes(password), false, 'A bootstrap password reached the database log');
    }
    compose(bootstrap);
    if (!legacy) assert.equal(query('zveno_owner', 'SELECT count(*) FROM pg_default_acl'), '0');
    compose(migrate);
    compose(migrate);
    if (legacy) {
      assert.equal(query('zveno_app', 'SELECT title FROM previous'), 'saved');
      query('zveno_owner', 'ALTER TABLE previous ADD COLUMN migrated boolean DEFAULT true');
      assert.equal(query('zveno_app', 'INSERT INTO previous DEFAULT VALUES RETURNING id'), '2');
    }
    query('zveno_owner', 'CREATE TABLE next_module (id serial PRIMARY KEY)');
    assert.equal(query('zveno_app', 'INSERT INTO next_module DEFAULT VALUES RETURNING id'), '1');
    for (const statement of [
      'CREATE TABLE accidental (id int)', 'CREATE TEMP TABLE accidental (id int)', 'CREATE SCHEMA accidental',
      'ALTER TABLE users ADD COLUMN accidental int', 'CREATE ROLE accidental', 'SET ROLE zveno_owner',
      'SET ROLE zveno', 'DELETE FROM _zveno_migrations', 'TRUNCATE users CASCADE',
    ]) {
      const result = run(sql('zveno_app'), statement);
      assert.notEqual(result.status, 0, statement);
      assert.match(result.stderr, /permission denied|must be owner|not allowed to SET ROLE/i);
    }
    compose(['up', '-d', '--wait', '--wait-timeout', '45', 'app']);
    const installed = compose(['exec', '-T', 'app', 'ls', '-1', 'node_modules/.bun']);
    assert.doesNotMatch(installed, /^(?:vite|svelte|bits-ui)@/m, 'Runtime contains admin build dependencies');
    assert.equal(query('zveno_app', 'SELECT name FROM themes'), 'default');
    if (!legacy) {
      query('zveno_owner', `
        INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash, created_at)
        VALUES ('contact', 'ru', 'Fixture', 'test@example.test', 'Old', repeat('a',64), now() - interval '91 days'),
               ('contact', 'ru', 'Fixture', 'test@example.test', 'Recent', repeat('b',64), now() - interval '89 days')`);
      const purge = (flag: string) => JSON.parse(compose(['exec', '-T', 'app', 'bun', 'run', 'forms:purge', flag]));
      assert.equal(purge('--dry-run').matched, 1);
      assert.equal(query('zveno_app', 'SELECT count(*) FROM form_submissions'), '2');
      assert.equal(purge('--apply').deleted, 1);
      assert.equal(purge('--apply').deleted, 0);
      assert.equal(query('zveno_app', 'SELECT message FROM form_submissions'), 'Recent');
    }
  });
}
