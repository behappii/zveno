import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { testPublisher } from './helpers/extension.ts';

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
    let diagnostic = result.stderr ?? '';
    for (const value of [env.POSTGRES_PASSWORD, env.ZVENO_OWNER_PASSWORD, env.ZVENO_APP_PASSWORD, env.REQUEST_TOKEN_SECRET]) {
      if (value) diagnostic = diagnostic.replaceAll(value, '[redacted]').replaceAll(encodeURIComponent(value), '[redacted]');
    }
    assert.equal(result.status, 0, diagnostic);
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
  assert.equal(config().operator.environment.THEME_PIN, 'builtin');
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
  compose(['run', '--rm', '-T', 'operator', 'sh', '-ec',
    'echo installed > /data/extensions/marker && echo pending > /data/staging/marker']);
  compose(['up', '-d', '--wait', '--wait-timeout', '45', 'app']);
  compose(['exec', '-T', 'app', 'sh', '-ec',
    'test "$(cat /data/extensions/marker)" = installed && test ! -e /data/staging/marker && ! (echo changed > /data/extensions/marker)']);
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

test('Empty runs approved release services with the deployed operator connection', { skip: !emptyImage }, t => {
  const { compose, run } = fixture(emptyImage);
  t.after(() => { compose(['--profile', 'ops', 'down', '-v']); });
  compose(['up', '-d', '--wait', 'postgres']);
  compose(['run', '--rm', '-T', 'bootstrap']);
  const operator = ['run', '--rm', '--no-deps', '-T'];
  const bun = ['operator', 'bun', '--no-env-file', '--no-install'];
  compose([...operator, ...bun, 'run', 'cms', 'migrate']);

  const { build, trust } = testPublisher();
  const archive = build({
    name: 'notes', version: '1.0.0', capabilities: ['database'],
    entrypoints: { server: 'server/index.js', service: 'service/index.js' },
    migrations: [{ id: 'notes-0000-deploy', path: 'migrations/0000_deploy.sql' }],
    backfills: [{ id: 'notes-deploy', version: 1 }],
  }, {
    'migrations/0000_deploy.sql': 'CREATE TABLE notes_deploy_entries (title text PRIMARY KEY);',
    'server/index.js': `import { writeFileSync } from 'node:fs';
      writeFileSync('/data/staging/deployed-notes-server-ran', 'unexpected');
      throw new Error('The application entry point must not run');`,
    'service/index.js': `import { sql } from 'drizzle-orm';
      for (const key of ['POSTGRES_PASSWORD', 'PGPASSWORD', 'DATABASE_URL', 'ZVENO_OWNER_PASSWORD',
        'ZVENO_APP_PASSWORD', 'REQUEST_TOKEN_SECRET', 'ZVENO_EXTENSION_SIGNING_KEY_FILE']) {
        if (Object.hasOwn(process.env, key)) throw new Error('Unexpected service environment');
      }
      export default [{ id: 'notes-deploy', version: 1, async run(tx) {
        const [access] = await tx.execute(sql.raw("SELECT current_user AS role, " +
          "has_table_privilege('zveno_app', 'notes_deploy_entries', 'SELECT') AS web_read"));
        if (access.role !== 'zveno_owner' || access.web_read) throw new Error('Unexpected migration grants');
        await tx.execute(sql.raw("INSERT INTO notes_deploy_entries VALUES ('ready')"));
      }}];`,
  });
  const sha256 = createHash('sha256').update(archive).digest('hex');
  const publicKey = trust.publishers.get('example')!.publicKey.export({ type: 'spki', format: 'pem' });
  const key = 'module/notes';
  const catalog = {
    formatVersion: 1, publishers: [{ name: 'example', publicKey }],
    packages: [{
      sha256, grants: ['database'], sql: true, service: true,
      data: { key, tables: ['notes_deploy_entries'], retention: [] },
      media: { formatVersion: 1, packageKey: key, sources: [] },
    }],
  };
  const result = run([...operator, '-e', 'REQUEST_TOKEN_SECRET=fixture-operator-only',
    '-e', 'ZVENO_EXTENSION_SIGNING_KEY_FILE=fixture-operator-only', ...bun, '-e', `
    import assert from 'node:assert/strict';
    import { existsSync } from 'node:fs';
    import { mkdtemp, writeFile } from 'node:fs/promises';
    import { join } from 'node:path';
    import { sql } from 'drizzle-orm';
    import { createDb, createUser } from '@zveno/db';
    import { coreMigrations } from '@zveno/db/core-migrations';
    import { createReleaseRegistry } from '@zveno/extension-runtime';
    import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';
    import { applyReleaseChange, planReleaseChange } from './scripts/lib/extension-lifecycle.ts';
    import { runReleaseServices } from './scripts/lib/extension-services.ts';
    import { createOperatorUpdates } from './scripts/lib/extension-updates.ts';

    let phase = 'operator environment';
    try {
      assert.equal(process.env.DATABASE_URL === 'postgres://zveno_owner@postgres:5432/zveno', true);
      assert.ok(process.env.PGPASSWORD);
      assert.ok(!Object.hasOwn(process.env, 'POSTGRES_PASSWORD'));
      assert.equal(process.env.ZVENO_DEPLOY_GRANTS, '1');
      assert.equal(process.env.REQUEST_TOKEN_SECRET === 'fixture-operator-only', true);
      assert.equal(process.env.ZVENO_EXTENSION_SIGNING_KEY_FILE === 'fixture-operator-only', true);
      const { db, close } = createDb(process.env.DATABASE_URL);
      try {
        phase = 'catalog setup';
        const { archive, catalog } = await Bun.stdin.json();
        const { sha256 } = catalog.packages[0];
        const dir = await mkdtemp('/data/staging/catalog-');
        const root = '/data/extensions';
        await writeFile(join(dir, sha256 + '.zip'), Buffer.from(archive, 'base64'));
        await writeFile(join(dir, 'catalog.json'), JSON.stringify(catalog));

        phase = 'site ownership';
        const { id: ownerId } = await createUser(db, { email: 'owner@example.test', role: 'admin', passwordHash: null });
        const { siteId, epoch: expectedEpoch } = await readSiteOwner(db);
        const { epoch } = await assignSiteOwner(db, { siteId, expectedEpoch, ownerId, actorId: 'test' });
        const [session] = await db.execute(sql.raw("INSERT INTO sessions " +
          "(user_id, token_hash, role_at_login, owner_epoch, expires_at) " +
          "SELECT owner_id, 'test', 'admin', epoch, now()+interval '1 hour' FROM extension_site RETURNING id"));
        const registry = createReleaseRegistry(db, root);
        await registry.acceptRelease([], { actorId: 'test', expectedGeneration: null });
        const ctx = { db, dir, root, site: { name: 'Empty', locales: ['ru'], defaultLocale: 'ru', modules: [], coreMigrations } };
        const change = async request => applyReleaseChange(ctx, request, {
          confirm: (await planReleaseChange(ctx, request)).digest, backup: async () => '0'.repeat(64),
        });

        phase = 'disabled installation';
        const key = 'module/notes';
        const installed = await change({ key, sha256, action: 'install' });
        const appMarker = '/data/staging/deployed-notes-server-ran';
        assert.ok(!existsSync(appMarker));
        const [before] = await db.execute(sql.raw("SELECT to_regclass('notes_deploy_entries') AS rel"));
        assert.equal(before.rel, null);
        await db.execute(sql.raw('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO zveno_app'));

        phase = 'release approval';
        const request = { key, action: 'enable' };
        const approved = await planReleaseChange(ctx, request);
        assert.deepEqual(approved.pending.map(step => step.id), ['notes-0000-deploy']);
        assert.deepEqual(approved.tasks, [{ key, id: 'notes-deploy', version: 1 }]);

        const service = createOperatorUpdates(ctx, { siteId, ownerId, epoch, sessionId: session.id });
        const plan = await service.planUpdate(request);
        const operationId = await service.applyUpdate(plan.id, installed);
        const steps = async stages => {
          for (let i = 1; i < stages.length; i++) {
            await service.advance(operationId, stages[i - 1], stages[i], stages[i] === 'backed-up' ? 'b'.repeat(64) : undefined);
          }
        };
        await steps(['queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating']);
        phase = 'approved release service';
        await runReleaseServices(ctx, approved, { databaseUrl: process.env.DATABASE_URL, deploy: true, operationId });

        phase = 'release activation';
        assert.ok(!existsSync(appMarker));
        assert.equal((await registry.readActiveRelease()).generation, installed);
        await steps(['migrating', 'migrated', 'probing', 'verified', 'published', 'ready']);
        const state = await service.readOperation(operationId);
        assert.equal(state.stage, 'ready');
        assert.equal((await registry.readActiveRelease()).generation, state.target);
        assert.ok(!existsSync(appMarker));
        console.log(JSON.stringify({ operationId, ownerId, dir }));
      } finally { await close(); }
    } catch {
      console.error('release fixture: ' + phase);
      process.exitCode = 1;
    }
  `], JSON.stringify({ archive: archive.toString('base64'), catalog }));
  const phase = ['operator environment', 'catalog setup', 'site ownership', 'disabled installation', 'release approval',
    'approved release service', 'release activation'].find(stage => result.stderr?.includes('release fixture: ' + stage));
  assert.equal(result.status, 0, 'Empty operator failed during ' + (phase ?? 'container startup'));

  const { operationId, ownerId, dir } = JSON.parse(result.stdout.trim().split('\n').at(-1)!);
  const app = [...operator, 'app', 'bun', '--no-env-file', '--no-install', '-e'];
  const webContext = `
    import { createDb } from '@zveno/db';
    import { resolveExtensionActor } from '@zveno/kernel/auth/extension-actor';
    import { readExtensionStatus, postExtensionCommand, readExtensionReply } from '@zveno/extension-runtime';
    const { ownerId, operationId, id } = await Bun.stdin.json();
    const { db, close } = createDb(process.env.DATABASE_URL);
    const actor = await resolveExtensionActor(db, ownerId, 'test');
  `;
  const id = compose([...app, webContext + `
    try {
      const current = await readExtensionStatus(db, operationId);
      if (current?.stage !== 'ready') throw new Error('Public status unavailable');
      console.log(await postExtensionCommand(db, actor, {
        kind: 'plan', generation: current.target, request: { key: current.key, action: 'disable' },
      }));
    } finally { await close(); }
  `], JSON.stringify({ ownerId, operationId }));
  assert.match(id, /^[0-9a-f-]{36}$/);
  compose([...operator, ...bun, '-e', `
    import { createDb } from '@zveno/db';
    import { coreMigrations } from '@zveno/db/core-migrations';
    import { processExtensionCommand } from './scripts/lib/extension-inbox.ts';
    const { db, close } = createDb(process.env.DATABASE_URL);
    try {
      const { dir } = await Bun.stdin.json();
      const site = { name: 'Empty', locales: ['ru'], defaultLocale: 'ru', modules: [], coreMigrations };
      if (!await processExtensionCommand({ db, dir, site, root: '/data/extensions' }, { enabled: true })) {
        throw new Error('Missing web request');
      }
    } finally { await close(); }
  `], JSON.stringify({ dir }));
  assert.equal(compose([...app, webContext + `
    try {
      const reply = await readExtensionReply(db, actor, id);
      console.log(reply.status === 'planned' ? reply.plan.request.action : reply.code);
    } finally { await close(); }
  `], JSON.stringify({ ownerId, id })), 'disable');

  const web = ['exec', '-T', 'postgres', 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'zveno_app', '-d', 'zveno'];
  assert.equal(compose(web, 'SELECT title FROM notes_deploy_entries'), 'ready');
  for (const statement of ['SELECT * FROM _zveno_migrations', 'SELECT * FROM extension_operations',
    'SELECT * FROM extension_update_plans', 'SELECT * FROM extension_update_events',
    'SELECT session_id FROM extension_requests', 'SELECT command FROM extension_requests',
    'SELECT plan_id FROM extension_request_results', 'DELETE FROM extension_request_results WHERE false',
    'UPDATE extension_requests SET processed_at = now() WHERE false',
    'UPDATE extension_operations SET stage = \'ready\' WHERE false', 'DELETE FROM extension_active WHERE false']) {
    const denied = run(web, statement);
    assert.notEqual(denied.status, 0, statement);
    assert.ok(denied.stderr?.includes('permission denied'), statement);
  }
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
    // Older operators granted DML to future objects. Upgrading must also work
    // directly via migrate, without running bootstrap or reaching the last step.
    if (legacy) {
      query('zveno_owner', `
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO zveno_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO zveno_app;
        CREATE TABLE entries (id int);
      `);
      assert.notEqual(run(migrate).status, 0);
      assert.equal(query('zveno_owner', `
        SELECT has_table_privilege('zveno_app', '_zveno_migrations', 'INSERT')
            OR has_table_privilege('zveno_app', 'extension_active', 'UPDATE')`), 'f');
      query('zveno_owner', 'DROP TABLE entries');
    }
    compose(migrate);
    compose(migrate);
    if (legacy) {
      assert.equal(query('zveno_app', 'SELECT title FROM previous'), 'saved');
      query('zveno_owner', 'ALTER TABLE previous ADD COLUMN migrated boolean DEFAULT true');
      assert.equal(query('zveno_app', 'INSERT INTO previous DEFAULT VALUES RETURNING id'), '2');
    }
    if (!legacy) {
      // Re-create the installed objects with the same restore flags as import.
      compose(['exec', '-T', 'postgres', 'sh', '-ec', `
        pg_dump -U zveno_owner -d zveno -Fc --no-owner --no-acl -f /tmp/zveno.dump
        pg_restore -U zveno_owner -d zveno --clean --if-exists --no-owner --no-acl --single-transaction --exit-on-error /tmp/zveno.dump
      `]);
      compose(migrate);
    }
    query('zveno_owner', `
      CREATE TABLE next_module (id serial PRIMARY KEY);
      CREATE TABLE extension_future (id serial PRIMARY KEY);
    `);
    const elevated = () => query('zveno_owner', `
      SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND (starts_with(relname, 'extension_') OR relname = '_zveno_migrations')
        AND relkind IN ('r', 'p') AND (
          has_table_privilege('zveno_app', oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege('zveno_app', oid, 'UPDATE,REFERENCES')
          OR (relname <> 'extension_requests' AND has_any_column_privilege('zveno_app', oid, 'INSERT'))
        ) ORDER BY relname`);
    assert.equal(elevated(), '');
    assert.notEqual(run(sql('zveno_app'), 'INSERT INTO next_module DEFAULT VALUES').status, 0);
    // Repair a prior ACL on a restored table, including PUBLIC and column grants.
    query('zveno_owner', `
      GRANT INSERT (id), UPDATE (id) ON extension_future TO PUBLIC;
      GRANT ALL ON extension_publishers, extension_operations, _zveno_migrations TO zveno_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO zveno_app;
    `);
    assert.ok(elevated().includes('extension_future'));
    compose(bootstrap);
    assert.equal(elevated(), '');
    query('zveno_owner', 'CREATE TABLE extension_after_bootstrap (id int)');
    assert.equal(elevated(), '');
    query('zveno_owner', 'GRANT ALL ON extension_versions, extension_active, extension_requests TO PUBLIC, zveno_app');
    compose(migrate);
    compose(migrate);
    assert.equal(elevated(), '');
    assert.equal(query('zveno_app', 'INSERT INTO next_module DEFAULT VALUES RETURNING id'), '1');
    query('zveno_app', 'SELECT * FROM extension_versions, extension_packages, extension_generations, extension_active LIMIT 0');
    query('zveno_app', 'SELECT site_id, owner_id, epoch FROM extension_site');
    query('zveno_app', 'SELECT media_id FROM extension_retained_media LIMIT 0');
    query('zveno_app', 'SELECT id, password_hash FROM users WHERE false FOR UPDATE');
    if (!legacy) {
      const owner = (...args: string[]) => JSON.parse(compose([
        'run', '--rm', '--no-deps', '-T', 'operator', 'bun', 'run', 'cms', 'extension', 'owner', ...args,
      ]));
      const { siteId, epoch, ownerId } = owner('show');
      assert.equal(ownerId, null);
      const adminId = query('zveno_owner', "INSERT INTO users (email, role) VALUES ('admin@example.test', 'admin') RETURNING id");
      const assigned = owner('assign', siteId, epoch, adminId);
      assert.equal(assigned.ownerId, Number(adminId));
      assert.equal(owner('revoke', siteId, assigned.epoch).ownerId, null);
    }
    const request = `INSERT INTO extension_requests (plan_id, actor_id, package_key, version, action)
      VALUES (gen_random_uuid(), '5', 'module/cms', '1.0.0', 'install') RETURNING id`;
    const requestId = query('zveno_app', request);
    assert.equal(query('zveno_owner', 'SELECT id FROM extension_requests'), requestId);
    for (const statement of [
      'CREATE TABLE accidental (id int)', 'CREATE TEMP TABLE accidental (id int)', 'CREATE SCHEMA accidental',
      'ALTER TABLE users ADD COLUMN accidental int', 'CREATE ROLE accidental', 'SET ROLE zveno_owner',
      'SET ROLE zveno', 'DELETE FROM _zveno_migrations', 'TRUNCATE users CASCADE',
      'SELECT * FROM _zveno_migrations', 'SELECT * FROM extension_operations', 'SELECT * FROM extension_publishers',
      'SELECT * FROM extension_owner_log', 'SELECT * FROM extension_data_policies', 'SELECT * FROM extension_media_policies',
      'SELECT * FROM extension_task_owners', 'SELECT * FROM extension_adoptions', 'SELECT * FROM extension_migrations', 'UPDATE extension_site SET owner_id = NULL',
      'SELECT package_key FROM extension_retained_media', 'DELETE FROM extension_retained_media',
      'DELETE FROM users', 'UPDATE users SET role = role', 'UPDATE users SET password_hash = NULL',
      "INSERT INTO users (email) VALUES ('invalid@example.test')",
      'SELECT actor_id FROM extension_requests', 'INSERT INTO extension_requests (id) VALUES (gen_random_uuid())',
      'INSERT INTO extension_requests (created_at) VALUES (now())', 'DELETE FROM extension_requests',
      'UPDATE extension_requests SET action = \'approve\'', 'INSERT INTO extension_operations DEFAULT VALUES',
      'UPDATE extension_packages SET grants = \'[]\'', 'DELETE FROM extension_versions',
      'UPDATE extension_active SET generation_id = gen_random_uuid()', 'DELETE FROM extension_after_bootstrap',
      "SELECT nextval('extension_future_id_seq')",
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
