import assert from 'node:assert/strict';
import test from 'node:test';
import { editorCredentials, email, postgresOnly, visitor, visitorSite } from './helpers/site-users.ts';

test('visitor registration and editor login keep separate credentials, cookies and CSRF tokens', postgresOnly, async (t) => {
  const { app, origin, cookies, login, registration } = await visitorSite(t);
  const editor = login.json();
  const account = registration.json();
  assert.equal(editor.user.role, 'editor');
  assert.deepEqual(account.user, { id: editor.user.id, email });
  assert.notEqual(account.csrfToken, editor.csrfToken);
  assert.notEqual(cookies.zveno_session, cookies.zveno_site_session);
  assert.equal(registration.headers['cache-control'], 'no-store');
  const [cookie] = registration.cookies;
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.secure, true);
  assert.equal(cookie.sameSite, 'Lax');
  assert.equal(cookie.path, '/');
  const accountPage = await app.inject({ url: '/account/login', cookies });
  assert.equal(accountPage.statusCode, 200);
  assert.ok(accountPage.body.includes(email));
  assert.ok(accountPage.body.includes(account.csrfToken));
  assert.ok(!accountPage.body.includes(editor.csrfToken));

  const session = (prefix: '/api' | '/_site', jar: Record<string, string>) =>
    app.inject({ url: `${prefix}/auth/session`, cookies: jar });
  assert.deepEqual((await session('/api', cookies)).json(), editor);
  assert.deepEqual((await session('/_site', cookies)).json(), account);
  assert.equal((await session('/api', { zveno_site_session: cookie.value })).statusCode, 401);
  assert.equal((await session('/_site', { zveno_session: cookies.zveno_session })).statusCode, 401);
  assert.equal((await session('/api', { zveno_session: cookie.value })).statusCode, 401);
  assert.equal((await session('/_site', { zveno_site_session: cookies.zveno_session })).statusCode, 401);
  const wrongPassword = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin }, payload: visitor });
  assert.equal(wrongPassword.statusCode, 401);
  const wrongVisitor = await app.inject({ method: 'POST', url: '/_site/auth/login', headers: { origin }, payload: editorCredentials });
  assert.equal(wrongVisitor.statusCode, 401);
  const duplicate = await app.inject({
    method: 'POST', url: '/_site/auth/register', cookies, payload: visitor,
    headers: { origin, 'x-csrf-token': account.csrfToken },
  });
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.json().error.code, 'email_taken');
  assert.equal(duplicate.cookies.length, 0);

  const logout = (prefix: '/api' | '/_site', csrf: string) => app.inject({
    method: 'POST', url: `${prefix}/auth/logout`, headers: { origin, 'x-csrf-token': csrf }, cookies,
  });
  assert.equal((await logout('/_site', editor.csrfToken)).statusCode, 403);
  assert.equal((await logout('/api', account.csrfToken)).statusCode, 403);
  assert.deepEqual((await session('/_site', cookies)).json(), account);
  const signedOut = await logout('/_site', account.csrfToken);
  assert.equal(signedOut.statusCode, 204);
  assert.deepEqual(signedOut.cookies.map(({ name, value }) => [name, value]), [['zveno_site_session', '']]);
  assert.equal((await session('/_site', cookies)).statusCode, 401);
  assert.deepEqual((await session('/api', cookies)).json(), editor);
  const signedOutPage = await app.inject({ url: '/account/login', cookies });
  assert.equal(signedOutPage.statusCode, 200);
  assert.ok(!signedOutPage.body.includes(email));

  const renewed = await app.inject({ method: 'POST', url: '/_site/auth/login', headers: { origin }, cookies, payload: visitor });
  assert.equal(renewed.statusCode, 200);
  assert.deepEqual(renewed.json().user, account.user);
  assert.deepEqual(renewed.cookies.map(({ name }) => name), ['zveno_site_session']);
  cookies.zveno_site_session = renewed.cookies[0].value;
  assert.notEqual(cookies.zveno_site_session, cookie.value);
  const editorOut = await logout('/api', editor.csrfToken);
  assert.equal(editorOut.statusCode, 204);
  assert.deepEqual(editorOut.cookies.map(({ name, value }) => [name, value]), [['zveno_session', '']]);
  assert.equal((await session('/api', cookies)).statusCode, 401);
  assert.deepEqual((await session('/_site', cookies)).json(), renewed.json());
});
