import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Socket } from 'node:net';
import test from 'node:test';
import { hashSessionToken } from '../packages/kernel/src/auth/sessions.ts';
import { defineModule, type ModuleContext } from '../packages/module-kit/src/index.ts';
import { createTestApp, origin, password } from './helpers/app.ts';

const probe = defineModule({
  name: 'probe',
  version: '0.0.1',
  permissions: [{ name: 'probe.manage', minRole: 'editor' }],
  register: (app, context) => {
    app.get('/open', { preHandler: context.auth.requireUser }, async (request) => ({
      id: request.user?.id,
    }));
    app.post('/guarded', { preHandler: context.auth.requirePermission('probe.manage') }, async () => ({
      ok: true,
    }));
  },
  registerSite: (app, context) => {
    app.get('/identity', async (request) => ({ user: await context.auth.sessionUser(request) }));
  },
});

const day = 24 * 60 * 60 * 1000;

test('logs in, reads the session and logs out', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    const anonymous = await app.inject({ method: 'GET', url: '/api/auth/session' });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.json().error.code, 'unauthenticated');

    const session = await login('editor@zveno.local');
    assert.deepEqual(session.user, {
      id: 2, email: 'editor@zveno.local', role: 'editor', permissions: ['media.upload', 'media.edit', 'media.delete', 'probe.manage'],
    });
    const current = await app.inject({ method: 'GET', url: '/api/auth/session', headers: session.headers });
    assert.equal(current.statusCode, 200);
    assert.equal(current.json().csrfToken, session.headers['x-csrf-token']);

    const logout = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: session.headers });
    assert.equal(logout.statusCode, 204);
    const after = await app.inject({ method: 'GET', url: '/api/auth/session', headers: session.headers });
    assert.equal(after.statusCode, 401);
  } finally {
    await app.close();
  }
});

test('answers the same way to a wrong password, unknown email and passwordless user', async () => {
  const { app } = await createTestApp({ modules: [probe] });
  try {
    const attempts = [
      { email: 'editor@zveno.local', password: 'wrong horse battery' },
      { email: 'nobody@zveno.local', password },
      { email: 'nopass@zveno.local', password },
    ];
    const bodies = new Set<string>();
    for (const [index, payload] of attempts.entries()) {
      const response = await app.inject({
        method: 'POST', url: '/api/auth/login', headers: { origin }, remoteAddress: `10.1.0.${index}`, payload,
      });
      assert.equal(response.statusCode, 401);
      assert.equal(response.cookies.length, 0);
      bodies.add(response.body);
    }
    assert.equal(bodies.size, 1);
    assert.equal(JSON.parse([...bodies][0]).error.message, 'Неверная почта или пароль');

    const empty = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, payload: { email: '' },
    });
    assert.equal(empty.statusCode, 400);
    assert.equal(empty.json().error.code, 'validation_failed');
  } finally {
    await app.close();
  }
});

test('accepts email in any case with surrounding spaces', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    assert.equal((await login('  Editor@Zveno.Local ')).user.id, 2);
  } finally {
    await app.close();
  }
});

test('stores only the token hash and sets safe cookie attributes', async () => {
  const { app, store } = await createTestApp({ modules: [probe] });
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin },
      payload: { email: 'admin@zveno.local', password },
    });
    const header = String(response.headers['set-cookie']);
    assert.match(header, /^zveno_session=/);
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Lax/);
    assert.match(header, /Path=\//);
    assert.match(header, /Max-Age=604800/);
    assert.doesNotMatch(header, /Secure/);
    const token = response.cookies[0].value;
    assert.equal(await store.findSession(token), null);
    assert.equal((await store.findSession(hashSessionToken(token)))?.user.id, 1);
  } finally {
    await app.close();
  }
});

test('rejects an expired session and renews an ageing one', async () => {
  let current = new Date('2026-10-13T10:00:00Z');
  const { app, store, login } = await createTestApp({ modules: [probe], now: () => current });
  try {
    const session = await login('admin@zveno.local');
    const hash = hashSessionToken(session.token);

    current = new Date(current.getTime() + 12 * 60 * 60 * 1000);
    const fresh = await app.inject({ method: 'GET', url: '/api/probe/open', headers: session.headers });
    assert.equal(fresh.statusCode, 200);
    assert.equal(fresh.headers['set-cookie'], undefined, 'осталось больше 6 дней — не продлеваем');

    current = new Date('2026-10-15T10:00:00Z');
    const renewed = await app.inject({ method: 'GET', url: '/api/probe/open', headers: session.headers });
    assert.equal(renewed.statusCode, 200);
    assert.match(String(renewed.headers['set-cookie']), /^zveno_session=/);
    assert.equal((await store.findSession(hash))?.expiresAt.getTime(), current.getTime() + 7 * day);

    current = new Date('2026-10-23T10:00:01Z');
    const expired = await app.inject({ method: 'GET', url: '/api/probe/open', headers: session.headers });
    assert.equal(expired.statusCode, 401);
  } finally {
    await app.close();
  }
});

for (const change of [{ role: 'admin' as const }, { passwordHash: null }]) {
  test(`a concurrent ${Object.keys(change)[0]} change prevents login with stale credentials`, async (t) => {
    const { app, store } = await createTestApp({ modules: [probe] });
    t.after(() => app.close());
    const create = store.createSession.bind(store);
    store.createSession = async (...args) => {
      // Password verification has completed, but the session is not yet committed.
      Object.assign(store.users[1], change);
      return create(...args);
    };
    const email = 'editor@zveno.local';
    const ip = '10.5.0.1';
    const response = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, remoteAddress: ip,
      payload: { email, password },
    });
    assert.equal(response.statusCode, 401);
    assert.equal(response.json().error.message, 'Неверная почта или пароль');
    assert.equal(response.cookies.length, 0);
    assert.equal((await store.countFailures({ email, ip, since: new Date(0) })).count, 1);
  });
}

test('a session cannot inherit new privileges in the API or in sessionUser', async (t) => {
  const { app, login, store } = await createTestApp({ modules: [probe] });
  t.after(() => app.close());
  const { headers } = await login('author@zveno.local');
  const identity = async () => (await app.inject({ url: '/_site/identity', headers })).json().user;
  assert.equal((await identity()).role, 'author');
  store.users[2].role = 'admin';
  assert.equal((await app.inject({ method: 'POST', url: '/api/probe/guarded', headers })).statusCode, 401);
  assert.equal(await identity(), null);
  assert.equal((await login('author@zveno.local')).user.role, 'admin');
});

test('renewal stops at 30 days and never extends the cookie past that limit', async (t) => {
  const start = Date.parse('2026-10-13T10:00:00Z');
  let current = start;
  const { app, login, store } = await createTestApp({ modules: [probe], now: () => new Date(current) });
  t.after(() => app.close());
  const { token, headers } = await login('admin@zveno.local');
  const request = () => app.inject({ url: '/api/auth/session', headers });
  current = start + day;
  assert.equal((await request()).headers['set-cookie'], undefined, 'six full days remaining');
  for (const days of [6, 12, 18, 22, 27]) {
    current = start + days * day;
    const renewed = await request();
    assert.equal(renewed.statusCode, 200);
    if (days === 27) {
      assert.match(String(renewed.headers['set-cookie']), /Max-Age=259200/);
    }
  }
  const deadline = start + 30 * day;
  assert.equal((await store.findSession(hashSessionToken(token)))?.expiresAt.getTime(), deadline);
  current = deadline - 1;
  const last = await request();
  assert.equal(last.statusCode, 200);
  assert.equal(last.headers['set-cookie'], undefined);
  current = deadline;
  assert.equal((await request()).statusCode, 401);
  assert.equal((await app.inject({ url: '/_site/identity', headers })).json().user, null);
});

test('the idle timeout rejects a session exactly seven days after login', async (t) => {
  let current = Date.parse('2026-10-13T10:00:00Z');
  const { app, login } = await createTestApp({ modules: [probe], now: () => new Date(current) });
  t.after(() => app.close());
  const { headers } = await login('author@zveno.local');
  current += 7 * day;
  assert.equal((await app.inject({ url: '/api/auth/session', headers })).statusCode, 401);
});

test('a WebSocket subscription rechecks the login role and absolute deadline before delivery', async (t) => {
  let context: ModuleContext;
  const realtime = defineModule({
    name: 'realtime', version: '0.0.1',
    register(_app, services) { context = services; },
    realtime: { updates: { async authorize(request) { return !!await context.auth.sessionUser(request); } } },
  });
  let now = Date.parse('2026-10-13T10:00:00Z');
  const { app, login, store } = await createTestApp({
    modules: [realtime], realtimeConnectionQuota: 2, now: () => new Date(now),
  });
  t.after(() => app.close());
  for (const reason of ['role', 'expiry']) {
    const { headers, token } = await login('editor@zveno.local');
    const socket = new Socket();
    const ws = await app.injectWS('/_site/realtime', { headers, rawHeaders: ['Origin', origin], socket });
    try {
      const subject = { channel: 'realtime.updates', key: reason };
      const next = () => once(ws, 'message').then(([data]) => JSON.parse(data.toString()));
      const subscribed = next();
      ws.send(JSON.stringify({ op: 'subscribe', ...subject }));
      assert.deepEqual(await subscribed, { op: 'subscribed', ...subject });
      if (reason === 'role') {
        store.users[1].role = 'admin';
      } else {
        await store.extendSession(hashSessionToken(token), new Date(now + 31 * day));
        now += 30 * day;
      }
      const revoked = next();
      await context!.realtime.publish('updates', reason, 2);
      assert.deepEqual(await revoked, { op: 'revoked', ...subject });
    } finally {
      ws.terminate();
      socket.destroy();
    }
  }
});

test('mutations need the site Origin and the CSRF token', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    const session = await login('editor@zveno.local');
    const call = (headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: '/api/probe/guarded', headers });

    assert.equal((await call(session.headers)).statusCode, 200);

    const { origin: _origin, ...withoutOrigin } = session.headers;
    const noOrigin = await call(withoutOrigin);
    assert.equal(noOrigin.statusCode, 403);
    assert.equal(noOrigin.json().error.code, 'csrf_failed');
    assert.equal((await call({ ...session.headers, origin: 'https://evil.example' })).statusCode, 403);

    const { 'x-csrf-token': _token, ...withoutToken } = session.headers;
    assert.equal((await call(withoutToken)).statusCode, 403);
    assert.equal((await call({ ...session.headers, 'x-csrf-token': 'wrong' })).statusCode, 403);

    const foreignLogin = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin: 'https://evil.example' },
      payload: { email: 'editor@zveno.local', password },
    });
    assert.equal(foreignLogin.statusCode, 403);
  } finally {
    await app.close();
  }
});

test('login succeeds while a stale session cookie is still in the browser', async () => {
  const { app, store, login } = await createTestApp({ modules: [probe] });
  try {
    const old = await login('editor@zveno.local');
    // Сессия ещё жива на сервере, а страница входа CSRF-значения не знает.
    const alive = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin, cookie: old.headers.cookie },
      payload: { email: 'admin@zveno.local', password },
    });
    assert.equal(alive.statusCode, 200);
    assert.equal(alive.json().user.id, 1);

    // Сессия удалена на сервере, cookie осталась.
    await store.deleteSession(hashSessionToken(old.token));
    const stale = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin, cookie: old.headers.cookie },
      payload: { email: 'admin@zveno.local', password },
    });
    assert.equal(stale.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('blocks password guessing with 429 and Retry-After', async () => {
  let current = new Date('2026-10-13T10:00:00Z');
  const { app } = await createTestApp({ modules: [probe], now: () => current });
  try {
    const attempt = (email: string, ip: string, secret = 'wrong horse battery') => app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, remoteAddress: ip,
      payload: { email, password: secret },
    });
    for (let index = 0; index < 5; index++) {
      assert.equal((await attempt('editor@zveno.local', '10.2.0.1')).statusCode, 401);
    }
    const blocked = await attempt('editor@zveno.local', '10.2.0.1', password);
    assert.equal(blocked.statusCode, 429, 'верный пароль во время блокировки не принимается');
    assert.equal(blocked.json().error.code, 'rate_limited');
    assert.equal(blocked.headers['retry-after'], '900');
    assert.equal((await attempt('editor@zveno.local', '10.2.0.2', password)).statusCode, 200);

    current = new Date('2026-10-13T10:15:01Z');
    assert.equal((await attempt('editor@zveno.local', '10.2.0.1', password)).statusCode, 200);
    // Успешный вход сбросил счётчик пары.
    for (let index = 0; index < 4; index++) {
      assert.equal((await attempt('editor@zveno.local', '10.2.0.1')).statusCode, 401);
    }

    for (let index = 0; index < 20; index++) {
      assert.equal((await attempt(`user${index}@zveno.local`, '10.2.0.3')).statusCode, 401);
    }
    assert.equal((await attempt('admin@zveno.local', '10.2.0.3', password)).statusCode, 429);
  } finally {
    await app.close();
  }
});

test('guards answer 401 without a session and 403 without the permission', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    const anonymous = await app.inject({ method: 'POST', url: '/api/probe/guarded', headers: { origin } });
    assert.equal(anonymous.statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/api/probe/open' })).statusCode, 401);

    const author = await login('author@zveno.local');
    const denied = await app.inject({ method: 'POST', url: '/api/probe/guarded', headers: author.headers });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.json().error.code, 'forbidden');
    assert.equal((await app.inject({ method: 'GET', url: '/api/probe/open', headers: author.headers })).json().id, 3);

    for (const email of ['editor@zveno.local', 'admin@zveno.local']) {
      const session = await login(email);
      assert.equal((await app.inject({ method: 'POST', url: '/api/probe/guarded', headers: session.headers })).statusCode, 200);
    }

    const missing = await app.inject({ method: 'GET', url: '/api/probe/nothing' });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.json().error.code, 'not_found');
  } finally {
    await app.close();
  }
});

test('refuses to boot with duplicate permissions or an unknown guard name', async () => {
  const clash = defineModule({
    name: 'clash', version: '0.0.1',
    permissions: [{ name: 'probe.manage', minRole: 'admin' }],
  });
  await assert.rejects(() => createTestApp({ modules: [probe, clash] }), /Duplicate permission/);

  const typo = defineModule({
    name: 'typo', version: '0.0.1',
    register: (app, context) => {
      app.get('/x', { preHandler: context.auth.requirePermission('typo.nothing') }, async () => ({}));
    },
  });
  await assert.rejects(() => createTestApp({ modules: [typo] }), /Unknown permission: typo\.nothing/);
});

test('security hook follows the matched route, not the raw URL spelling', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    const credentials = { email: 'editor@zveno.local', password };
    const encodedLogin = await app.inject({ method: 'POST', url: '/%61pi/auth/login', payload: credentials });
    assert.equal(encodedLogin.statusCode, 403);
    assert.equal(encodedLogin.json().error.code, 'csrf_failed');
    const foreign = await app.inject({
      method: 'POST', url: '/%61pi/auth/login', headers: { origin: 'https://evil.example' }, payload: credentials,
    });
    assert.equal(foreign.statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/%61pi/auth/logout' })).statusCode, 403);

    const session = await login('editor@zveno.local');
    const { 'x-csrf-token': _token, ...withoutToken } = session.headers;
    const guarded = await app.inject({ method: 'POST', url: '/%61pi/probe/guarded', headers: withoutToken });
    assert.equal(guarded.statusCode, 403);
    assert.equal(guarded.json().error.code, 'csrf_failed');

    const stale = await app.inject({
      method: 'POST', url: '/api/auth/%6cogin', headers: { origin, cookie: session.headers.cookie },
      payload: credentials,
    });
    assert.equal(stale.statusCode, 200);

    assert.equal((await app.inject({ method: 'POST', url: '/%61pi/nothing', headers: { origin } })).statusCode, 404);
  } finally {
    await app.close();
  }
});

test('concurrent wrong passwords cannot exceed the attempt limit', async () => {
  const { app } = await createTestApp({ modules: [probe] });
  try {
    const attempt = (secret: string, ip: string) => app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin }, remoteAddress: ip,
      payload: { email: 'editor@zveno.local', password: secret },
    });
    const wrong = await Promise.all(
      Array.from({ length: 8 }, () => attempt('wrong horse battery', '10.3.0.1')),
    );
    const codes = wrong.map((response) => response.statusCode).sort();
    assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429, 429]);

    const good = await Promise.all(Array.from({ length: 8 }, () => attempt(password, '10.3.0.2')));
    assert.deepEqual(good.map((response) => response.statusCode), Array(8).fill(200));
    for (let index = 0; index < 4; index++) {
      assert.equal((await attempt('wrong horse battery', '10.3.0.2')).statusCode, 401);
    }
  } finally {
    await app.close();
  }
});

test('with one trusted hop a spoofed left-most X-Forwarded-For does not dodge the limit', async () => {
  const { app } = await createTestApp({ modules: [probe], env: { trustProxy: 1 } });
  try {
    const attempt = (spoofed: string, secret = 'wrong horse battery') => app.inject({
      method: 'POST', url: '/api/auth/login', remoteAddress: '10.9.9.9',
      headers: { origin, 'x-forwarded-for': `${spoofed}, 203.0.113.7` },
      payload: { email: 'editor@zveno.local', password: secret },
    });
    for (let index = 0; index < 5; index++) {
      assert.equal((await attempt(`198.51.100.${index + 1}`)).statusCode, 401);
    }
    const blocked = await attempt('198.51.100.200', password);
    assert.equal(blocked.statusCode, 429);
    const other = await app.inject({
      method: 'POST', url: '/api/auth/login', remoteAddress: '10.9.9.9',
      headers: { origin, 'x-forwarded-for': '198.51.100.1, 203.0.113.8' },
      payload: { email: 'editor@zveno.local', password },
    });
    assert.equal(other.statusCode, 200, 'другой реальный клиент за тем же прокси не заблокирован');
  } finally {
    await app.close();
  }
});

test('login and session responses are not cacheable', async () => {
  const { app, login } = await createTestApp({ modules: [probe] });
  try {
    const wrong = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin },
      payload: { email: 'editor@zveno.local', password: 'wrong horse battery' },
    });
    assert.equal(wrong.headers['cache-control'], 'no-store');
    const session = await login('editor@zveno.local');
    const loginAgain = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: { origin },
      payload: { email: 'editor@zveno.local', password },
    });
    assert.equal(loginAgain.headers['cache-control'], 'no-store');
    const current = await app.inject({ method: 'GET', url: '/api/auth/session', headers: session.headers });
    assert.equal(current.headers['cache-control'], 'no-store');
    const anonymous = await app.inject({ method: 'GET', url: '/api/auth/session' });
    assert.equal(anonymous.headers['cache-control'], 'no-store');
  } finally {
    await app.close();
  }
});

test('session cookie is Secure in production or behind an https origin', async () => {
  const cases = [
    { env: { production: true }, secure: true },
    { env: { publicOrigin: 'https://zveno.example', production: false }, secure: true },
    { env: { publicOrigin: 'http://127.0.0.1:3000', production: false }, secure: false },
  ];
  for (const { env, secure } of cases) {
    const { app } = await createTestApp({ modules: [probe], env });
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/auth/login',
        headers: { origin: env.publicOrigin ?? origin },
        payload: { email: 'admin@zveno.local', password },
      });
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(/;\s*Secure/i.test(String(response.headers['set-cookie'])), secure, JSON.stringify(env));
    } finally {
      await app.close();
    }
  }
});

test('an Origin mismatch logs the category and HTTP metadata without header values', async () => {
  const lines: string[] = [];
  const stream = { write: (line: string) => { lines.push(line); } };
  const { app } = await createTestApp({
    modules: [probe],
    logger: { level: 'warn', stream },
  });
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/auth/login',
      headers: { origin: 'https://private-origin.example.test', cookie: 'zveno_session=secret-token-value' },
      payload: { email: 'editor@zveno.local', password },
    });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'csrf_failed');
    assert.match(response.json().error.message, /адрес/);
    assert.doesNotMatch(response.body, /private-origin/);
    const warnings = lines.map((line) => JSON.parse(line)).filter((entry) => entry.level === 40);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].event, 'csrf_origin_mismatch');
    assert.equal(warnings[0].route, '/api/auth/login');
    assert.equal(warnings[0].status, 403);
    assert.match(warnings[0].requestId, /^[\da-f-]{36}$/);
    assert.doesNotMatch(lines.join(''), /private-origin|secret-token-value|correct horse/);
  } finally {
    await app.close();
  }
});
