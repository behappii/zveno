import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Socket } from 'node:net';
import test, { type TestContext } from 'node:test';
import { setUserRole } from '@zveno/db';
import { createApp } from '@zveno/kernel';
import { defineModule, type ModuleContext } from '@zveno/module-kit';
import { createSiteUsers, type SiteUsers } from '@zveno/site-users';
import WebSocket from 'ws';
import type { TestDatabaseEnv } from './helpers/database.ts';
import { editorCredentials, email, postgresOnly, visitorSite } from './helpers/site-users.ts';

const path = '/_site/realtime';
const visitor = { channel: 'records.visitor', key: '1' };
const editor = { channel: 'records.editor', key: '1' };

test('only a WebSocket upgrade with one matching Origin may open the realtime route', async (t) => {
  const module = defineModule({
    name: 'records', version: '1', realtime: { visitor: { authorize: async () => true } },
  });
  const { app } = await createApp({
    name: 'Realtime', defaultLocale: 'ru', locales: ['ru'], coreMigrations: [], modules: [module],
  }, { logger: false, adminDir: null });
  t.after(() => app.close());
  assert.equal((await app.inject({ url: path })).statusCode, 404);
  const origin = 'http://127.0.0.1:3000';
  for (const origins of [[], ['https://other.example.test'], [origin, origin]]) {
    const socket = new Socket();
    try {
      await assert.rejects(app.injectWS(path, {
        headers: { origin: origins[0] }, rawHeaders: origins.flatMap(value => ['Origin', value]), socket,
      }), /Unexpected server response: 403/);
    } finally {
      socket.destroy();
    }
  }
  const socket = new Socket();
  try {
    const ws = await app.injectWS(path, { headers: { origin }, rawHeaders: ['Origin', origin], socket });
    ws.terminate();
  } finally {
    socket.destroy();
  }
});

async function server(t: TestContext, database: TestDatabaseEnv) {
  let context: ModuleContext;
  let users: SiteUsers;
  const records = defineModule({
    name: 'records', version: '1', requires: ['site-users'],
    permissions: [{ name: 'records.edit', minRole: 'editor' }],
    register(_app, services) {
      context = services;
      users = createSiteUsers(services);
    },
    realtime: {
      visitor: {
        async authorize(request, key) {
          const session = await users.session(request);
          return session !== null && String(session.user.id) === key;
        },
      },
      editor: {
        async authorize(request) {
          return (await context.auth.sessionUser(request))?.permissions.includes('records.edit') === true;
        },
      },
    },
  });
  const site = await visitorSite(t, database, [records]);
  const address = await site.app.listen({ host: '127.0.0.1', port: 0 });
  return {
    ...site, url: address.replace('http:', 'ws:') + path,
    publish: (channel: 'visitor' | 'editor', version: number) => context.realtime.publish(channel, '1', version),
  };
}

async function connect(t: TestContext, site: Awaited<ReturnType<typeof server>>, cookies = site.cookies) {
  const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ');
  const socket = new WebSocket(site.url, { headers: { origin: site.origin, cookie } });
  t.after(() => socket.terminate());
  const messages: string[] = [];
  socket.on('message', data => messages.push(data.toString()));
  await once(socket, 'open', { signal: AbortSignal.timeout(2_000) });
  async function expectMessage(expected: object) {
    if (!messages.length) await once(socket, 'message', { signal: AbortSignal.timeout(2_000) });
    assert.deepEqual(JSON.parse(messages.shift()!), expected);
  }
  return {
    expectMessage,
    async expectShutdown() {
      const [code] = await once(socket, 'close', { signal: AbortSignal.timeout(3_000) });
      assert.equal(code, 1001);
      // The close frame follows all previous messages, including any unexpected publication.
      assert.deepEqual(messages, []);
    },
    async subscribe(subject: typeof visitor, allowed = true) {
      socket.send(JSON.stringify({ op: 'subscribe', ...subject }));
      await expectMessage(allowed ? { op: 'subscribed', ...subject } : { op: 'error', code: 'forbidden' });
    },
  };
}

test('independent database sites isolate realtime delivery, revocation and server shutdown', postgresOnly, async (t) => {
  const first = await server(t, 'TEST_DATABASE_URL');
  const second = await server(t, 'TEST_DATABASE_URL_SECOND');
  // The same database may have multiple URLs, and independent clusters can reuse a database name.
  const [scope] = await second.client`
    SELECT EXISTS (SELECT FROM pg_catalog.pg_namespace WHERE nspname = ${first.schema}) AS shared
  `;
  assert.equal(scope.shared, false, 'TEST_DATABASE_URL_SECOND must point to a different database');
  const foreign = await connect(t, second, first.cookies);
  await foreign.subscribe(visitor, false);
  await foreign.subscribe(editor, false);

  const a = await connect(t, first);
  const b = await connect(t, second);
  for (const peer of [a, b]) {
    await peer.subscribe(visitor);
    await peer.subscribe(editor);
  }
  await first.publish('editor', 1);
  await a.expectMessage({ op: 'changed', ...editor, version: 1 });
  await first.publish('visitor', 2);
  await a.expectMessage({ op: 'changed', ...visitor, version: 2 });
  await second.publish('visitor', 3);
  await b.expectMessage({ op: 'changed', ...visitor, version: 3 });

  assert.equal(await setUserRole(first.db, email, 'author'), true);
  assert.equal((await first.app.inject({ url: '/api/auth/session', cookies: first.cookies })).statusCode, 401);
  await first.publish('editor', 4);
  await a.expectMessage({ op: 'revoked', ...editor });
  await a.subscribe(editor, false);
  const relogin = await first.app.inject({
    method: 'POST', url: '/api/auth/login', headers: { origin: first.origin }, payload: editorCredentials,
  });
  assert.equal(relogin.statusCode, 200);
  assert.equal(relogin.json().user.role, 'author');
  assert.deepEqual(relogin.cookies.map(({ name }) => name), ['zveno_session']);
  const authorCookies = { ...first.cookies, zveno_session: relogin.cookies[0].value };
  const session = await first.app.inject({ url: '/api/auth/session', cookies: authorCookies });
  assert.equal(session.statusCode, 200);
  assert.equal(session.json().user.role, 'author');
  const author = await connect(t, first, authorCookies);
  await author.subscribe(editor, false);
  await author.subscribe(visitor);
  await first.publish('visitor', 5);
  for (const peer of [a, author]) await peer.expectMessage({ op: 'changed', ...visitor, version: 5 });
  const logout = await first.app.inject({
    method: 'POST', url: '/_site/auth/logout', cookies: first.cookies,
    headers: { origin: first.origin, 'x-csrf-token': first.registration.json().csrfToken },
  });
  assert.equal(logout.statusCode, 204);
  await first.publish('visitor', 6);
  for (const peer of [a, author]) await peer.expectMessage({ op: 'revoked', ...visitor });
  await first.publish('visitor', 7);
  await first.publish('editor', 8);
  for (const peer of [a, author]) await peer.subscribe(visitor, false);
  await Promise.all([a.expectShutdown(), author.expectShutdown(), first.app.close()]);
  await second.publish('editor', 9);
  await b.expectMessage({ op: 'changed', ...editor, version: 9 });
  await second.publish('visitor', 10);
  await b.expectMessage({ op: 'changed', ...visitor, version: 10 });
  await Promise.all([b.expectShutdown(), foreign.expectShutdown(), second.app.close()]);
});
