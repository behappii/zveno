// Copied to an isolated production installation. Only verified files are present.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { createApp } from '@zveno/kernel';

for (const name of ['vite', 'svelte', '@zveno/site-users', '@zveno/admin']) {
  assert.throws(() => import.meta.resolve(name), undefined, name);
}
const dir = join(import.meta.dirname, 'release');
const { default: visitors } = await import('./release/server/index.js');
assert.equal(visitors.name, 'site-users');
assert.equal(visitors.version, '0.1.1');
assert.equal(visitors.optionalTemplates, undefined);
const migration = join(dir, 'migrations/0000_site_users.sql');
assert.deepEqual(visitors.migrations, [{ id: 'site-users-0000', path: migration }]);
assert.match(await readFile(migration, 'utf8'), /CREATE TABLE site_users/);
const url = process.env.TEST_DATABASE_URL;
if (url) await runMigrations([...coreMigrations, ...visitors.migrations], url);
const origin = 'https://site.test';
let themed = false;
const { app } = await createApp({
  name: 'Portable', locales: ['ru', 'en'], defaultLocale: 'ru', coreMigrations, modules: [visitors],
}, {
  database: url ? createDb(url) : { db: {}, close: async () => {} },
  settingsStore: url ? undefined : { getMany: async () => ({}) },
  public: {
    assetBase: '',
    supports(name) { return themed && name === 'site-users/auth'; },
    render(name, props) {
      assert.equal(name, 'site-users/auth');
      assert.equal(props.account.title, 'Вход');
      return { head: '', body: 'Theme override' };
    },
  },
  logger: false, adminDir: null,
  env: { production: false, publicOrigin: origin, trustProxy: false, requestTokenSecret: 'a'.repeat(64) },
});
try {
  assert.deepEqual((await app.inject('/api/health')).json().modules, ['site-users@0.1.1']);
  for (const [path, title] of [['/account/login', 'Вход'], ['/en/account/register', 'Create an account']]) {
    const page = await app.inject(path);
    assert.equal(page.statusCode, 200);
    assert.ok(page.body.includes(title));
    assert.ok(page.body.includes('/site-users-assets/auth.css'));
  }
  for (const name of ['auth.css', 'zveno.css', 'fonts/onest-cyrillic.woff2']) {
    const response = await app.inject('/site-users-assets/' + name);
    assert.equal(response.statusCode, 200);
    assert.ok(response.rawPayload.length);
  }
  themed = true;
  assert.match((await app.inject('/account/login')).body, /Theme override/);
  // An unrelated copy of the SDK would turn the module's ApiError into an HTTP 500.
  const anonymous = await app.inject('/_site/auth/session');
  assert.equal(anonymous.statusCode, 401);
  assert.equal(anonymous.json().error.code, 'unauthenticated');
  if (url) {
    const payload = { email: 'visitor@example.test', password: 'test visitor password' };
    const register = await app.inject({ method: 'POST', url: '/_site/auth/register', headers: { origin }, payload });
    assert.equal(register.statusCode, 201);
    const cookies = { zveno_site_session: register.cookies[0].value };
    const session = await app.inject({ url: '/_site/auth/session', cookies });
    assert.equal(session.json().user.email, payload.email);
    const logout = await app.inject({
      method: 'POST', url: '/_site/auth/logout', cookies,
      headers: { origin, 'x-csrf-token': session.json().csrfToken },
    });
    assert.equal(logout.statusCode, 204);
    assert.equal((await app.inject({ url: '/_site/auth/session', cookies })).statusCode, 401);
    const login = await app.inject({ method: 'POST', url: '/_site/auth/login', headers: { origin }, payload });
    assert.equal(login.statusCode, 200);
    assert.equal(login.json().user.id, session.json().user.id);
  }
} finally {
  await app.close();
}
