import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleContext, SiteValues } from '@zveno/module-kit';
import { createTestApp } from './helpers/app.ts';

const endpoint = '/api/settings/site';
const values: SiteValues = {
  'site.name': 'Site', 'site.tagline': 'Tagline', 'site.description': 'Description', 'site.contactEmail': 'a@example.test',
};

test('site settings work without modules and use the configured default locale', async (t) => {
  const locales = ['fr', 'ru'];
  const { app, login } = await createTestApp({ modules: [], locales });
  t.after(() => app.close());
  const { headers, user } = await login('admin@zveno.local');
  assert.ok(user.permissions.includes('site.manage'));
  const saved = await app.inject({
    method: 'PUT', url: endpoint + '/ru', headers, payload: { values: { ...values, 'site.name': ' Site ' } },
  });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json().values, values);
  assert.deepEqual((await app.inject({ url: endpoint, headers })).json(), { locale: 'ru', locales, values });
  assert.deepEqual((await app.inject({ url: endpoint + '/fr', headers })).json(), {
    locale: 'fr', locales,
    values: { 'site.name': '', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '' },
  });
});

test('site settings read legacy values, leave unrelated keys alone and invalidate cached pages', async (t) => {
  let context!: ModuleContext;
  const { app, login } = await createTestApp({
    modules: [{ name: 'probe', version: '1', register(_app, ctx) { context = ctx; } }],
    env: { htmlCache: true },
  });
  t.after(() => app.close());
  const { headers } = await login('admin@zveno.local');
  await context.settings.setMany({ 'site.name': { value: 'Legacy' }, 'site.private': 'hidden' }, 'ru');
  const cached = context.htmlCache!.begin();
  const key = { path: '/', locale: 'ru', theme: 'default' };
  cached.set(key, 'old');
  const result = await app.inject({ url: endpoint, headers });
  assert.equal(result.statusCode, 200, result.body);
  assert.deepEqual(result.json().values, {
    'site.name': 'Legacy', 'site.tagline': '', 'site.description': '', 'site.contactEmail': '',
  });
  assert.equal(cached.get(key), 'old');
  const saved = await app.inject({ method: 'PUT', url: endpoint + '/ru', headers, payload: { values } });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(cached.get(key), undefined);
  assert.deepEqual(await context.settings.getMany(['site.private'], 'ru'), { 'site.private': 'hidden' });
});

test('site settings require an administrator and CSRF protection without CMS', async (t) => {
  const { app, login } = await createTestApp({ modules: [] });
  t.after(() => app.close());
  const url = endpoint + '/ru';
  assert.equal((await app.inject({ url: endpoint })).statusCode, 401);
  for (const role of ['author', 'editor']) {
    const { headers } = await login(role + '@zveno.local');
    assert.equal((await app.inject({ url: endpoint, headers })).statusCode, 403);
    assert.equal((await app.inject({ url, headers })).statusCode, 403);
    assert.equal((await app.inject({ method: 'PUT', url, headers, payload: { values } })).statusCode, 403);
  }
  const { headers: { origin, cookie } } = await login('admin@zveno.local');
  const failed = await app.inject({ method: 'PUT', url, headers: { origin, cookie }, payload: { values } });
  assert.equal(failed.statusCode, 403);
  assert.equal(failed.json().error.code, 'csrf_failed');
});

test('site settings reject unknown locales, extra keys, incomplete values and invalid field data', async (t) => {
  const { app, login } = await createTestApp({ modules: [], locales: ['ru'] });
  t.after(() => app.close());
  const { headers } = await login('admin@zveno.local');
  assert.equal((await app.inject({ url: endpoint + '/fr', headers })).statusCode, 404);
  assert.equal((await app.inject({ method: 'PUT', url: endpoint + '/fr', headers, payload: { values } })).statusCode, 404);
  for (const [payload, field] of [
    [{ values, menus: {} }, ''],
    [{ values: { ...values, 'cms.menu.header': [] } }, 'values'],
    [{ values: { 'site.name': 'incomplete' } }, 'values.site.tagline'],
    [{ values: { ...values, 'site.name': 'a'.repeat(201) } }, 'values.site.name'],
    [{ values: { ...values, 'site.contactEmail': 'invalid' } }, 'values.site.contactEmail'],
  ] as const) {
    const response = await app.inject({ method: 'PUT', url: endpoint + '/ru', headers, payload });
    assert.equal(response.statusCode, 422, response.body);
    assert.equal(response.json().error.code, 'validation_failed');
    assert.ok(response.json().error.fields[field]);
  }
  assert.equal((await app.inject({ url: endpoint, headers })).json().values['site.name'], '');
});

test('old CMS site API and separate menu and site writes share data without overwriting each other', async (t) => {
  const { app, login } = await createTestApp();
  t.after(() => app.close());
  const { headers } = await login('admin@zveno.local');
  const siteUrl = '/api/cms/site/ru';
  const url = '/api/cms/menus/ru';
  const initial = { values, menus: { header: [], footer: [] } };
  const saved = await app.inject({ method: 'PUT', url: siteUrl, headers, payload: initial });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(saved.json(), initial);
  const menus = { header: [{ id: 'home', label: 'Home', target: { kind: 'url', href: '/' } }], footer: [] };
  const updated = await app.inject({ method: 'PUT', url, headers, payload: { menus } });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.deepEqual(updated.json(), { menus });
  assert.deepEqual((await app.inject({ url: siteUrl, headers })).json(), { values, menus });
  const changed = { ...values, 'site.name': 'Changed' };
  const write = await app.inject({ method: 'PUT', url: endpoint + '/ru', headers, payload: { values: changed } });
  assert.equal(write.statusCode, 200, write.body);
  assert.deepEqual((await app.inject({ url: siteUrl, headers })).json(), { values: changed, menus });
  assert.equal((await app.inject({ method: 'PUT', url, headers, payload: initial })).statusCode, 422);
  const editor = await login('editor@zveno.local');
  assert.equal((await app.inject({ method: 'PUT', url, headers: editor.headers, payload: { menus } })).statusCode, 403);
});
