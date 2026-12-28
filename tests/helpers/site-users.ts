import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { createUser } from '@zveno/db';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { createApp } from '@zveno/kernel';
import { hashPassword } from '@zveno/kernel/auth/passwords';
import type { ModuleDefinition } from '@zveno/module-kit';
import { siteUsersModule } from '@zveno/site-users';
import { testSchema, type TestDatabaseEnv } from './database.ts';

export const postgresOnly = { skip: process.env.TEST_SITE_USERS_DB !== '1' };
export const email = 'reader@example.test';
export const visitor = { email, password: 'visitor password' };
export const editorCredentials = { email, password: 'editor password' };

export async function visitorSite(
  t: TestContext,
  database: TestDatabaseEnv = 'TEST_DATABASE_URL',
  modules: ModuleDefinition[] = [],
) {
  const { url, connect, client, schema } = await testSchema(t, 'zveno_test', database);
  await runMigrations([...coreMigrations, ...siteUsersModule.migrations], url);
  const db = connect();
  const origin = database === 'TEST_DATABASE_URL' ? 'https://first.example.test' : 'https://second.example.test';
  const { app } = await createApp({
    name: 'Visitors', locales: ['ru'], defaultLocale: 'ru', coreMigrations, modules: [siteUsersModule, ...modules],
  }, {
    adminDir: null, logger: false, database: { db, close: async () => {} },
    public: { assetBase: '', render() { throw new Error('Expected the Site Users fallback template'); } },
    env: { production: false, publicOrigin: origin, trustProxy: false, requestTokenSecret: 'a'.repeat(64) },
  });
  t.after(() => app.close());

  // Give both accounts the same address and ID so that only the session distinguishes them.
  await createUser(db, { email, role: 'editor', passwordHash: await hashPassword(editorCredentials.password) });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload: editorCredentials });
  assert.equal(login.statusCode, 200, login.body);
  assert.deepEqual(login.cookies.map(({ name }) => name), ['zveno_session']);
  const registration = await app.inject({
    method: 'POST', url: '/_site/auth/register', headers: { origin }, cookies: { zveno_session: login.cookies[0].value },
    payload: { ...visitor, email: '  Reader@Example.Test ' },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  assert.deepEqual(registration.cookies.map(({ name }) => name), ['zveno_site_session']);
  const cookies = { zveno_session: login.cookies[0].value, zveno_site_session: registration.cookies[0].value };
  return { app, origin, db, client, schema, cookies, login, registration };
}
