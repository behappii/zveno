import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import type { FastifyInstance } from 'fastify';
import { resolvePublishedRedirect } from '../modules/cms/src/redirects/resolve.ts';
import { registerSeoRoutes } from '../modules/cms/src/seo/routes.ts';
import { BlockMigrationError, upgradeBlocks } from '../packages/block-kit/src/registry.ts';
import { createDb } from '../packages/db/src/index.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { requestLogFields } from '../packages/module-kit/src/logging.ts';
import { siteConfig } from '../site.config.ts';

type LogEntry = { event: string; route?: string | null; status?: number; requestId?: string; level: number };

async function setup(configureServer: (app: FastifyInstance) => void) {
  const lines: string[] = [];
  const { app } = await createApp({ ...siteConfig, modules: [] }, {
    adminDir: null,
    authStore: new MemoryAuthStore(),
    database: createDb('postgres://synthetic@127.0.0.1:9/no-zveno'),
    logger: { level: 'trace', stream: { write: (line) => { lines.push(line); } } },
    configureServer,
  });
  return { app, lines, entries: (): LogEntry[] => lines.map((line) => JSON.parse(line)) };
}

const injectedId = 'PRIVATE_REQUEST_ID_617';
const requestHeaders = {
  host: 'private-host-617.example.test',
  cookie: 'zveno_session=PRIVATE_COOKIE_617',
  authorization: 'Bearer PRIVATE_AUTH_617',
  'request-id': injectedId,
  'x-request-id': injectedId,
  'x-forwarded-for': '198.51.100.70',
};

const privateError = (): Error => {
  const cause = new Error('PRIVATE_CAUSE_617');
  const error = new Error('PRIVATE_ERROR_617', { cause });
  error.stack = 'PRIVATE_STACK_617';
  return Object.assign(error, {
    code: 'PRIVATE_ERROR_CODE_617',
    query: 'SELECT * FROM submissions WHERE email = $1',
    params: ['PRIVATE_SQL_617@example.test'],
  });
};

test('HTTP logs contain a route template, status, event and a server-generated ID', async (t) => {
  const f = await setup((app) => {
    app.get('/logging/:slug', async () => ({ ok: true }));
    app.get('/logging/files/*', async () => ({ ok: true }));
  });
  t.after(() => f.app.close());

  const requests = [
    { url: '/logging/PRIVATE_SLUG_617%40example.test?search=PRIVATE_QUERY_617', route: '/logging/:slug', status: 200 },
    { url: '/logging/files/PRIVATE_FILE_617/secret.png?key=PRIVATE_QUERY_617', route: '/logging/files/*', status: 200 },
    { url: '/PRIVATE_MISSING_PATH_617?token=PRIVATE_QUERY_617', route: null, status: 404 },
    { url: '/logging/%ZZPRIVATE_BAD_PATH_617', route: null, status: 400 },
  ];
  for (const { url, status } of requests) {
    const response = await f.app.inject({ url, headers: requestHeaders, remoteAddress: '198.51.100.71' });
    assert.equal(response.statusCode, status);
  }
  assert.doesNotMatch(f.lines.join(''), /PRIVATE_|private-host-617|198\.51\.100\./);

  const events = f.entries().filter((entry) => entry.event === 'request_completed');
  assert.deepEqual(events.map(({ route, status }) => ({ route, status })), requests.map(({ route, status }) => ({ route, status })));
  for (const event of events) {
    assert.match(event.requestId ?? '', /^[\da-f-]{36}$/);
    assert.deepEqual(Object.keys(event).sort(), ['event', 'level', 'requestId', 'route', 'status', 'time']);
  }
  assert.equal(new Set(events.map((event) => event.requestId)).size, requests.length);
});

test('kernel and SEO failures record categories without the exception, SQL, stack or cause', async (t) => {
  const f = await setup((app) => {
    app.post('/logging/:slug', async () => { throw privateError(); });
    const fail = async () => { throw privateError(); };
    registerSeoRoutes(app, { sitemapIndex: fail, sitemap: fail, rss: fail }, {
      locales: ['ru'], defaultLocale: 'ru', rss: true,
    });
  });
  t.after(() => f.app.close());

  const error = await f.app.inject({
    method: 'POST', url: '/logging/PRIVATE_SLUG_617', headers: requestHeaders, payload: { message: 'PRIVATE_BODY_617' },
  });
  const feed = await f.app.inject('/rss.xml?key=PRIVATE_QUERY_617');
  assert.equal(error.statusCode, 500);
  assert.equal(error.json().error.code, 'internal_error');
  assert.equal(feed.statusCode, 503);
  assert.doesNotMatch(f.lines.join('') + error.body + feed.body, /PRIVATE_|SELECT \* FROM|private-host-617/);

  const errors = f.entries().filter((entry) => entry.level === 50);
  assert.deepEqual(errors.map(({ route, status, event }) => ({ route, status, event })), [
    { route: '/logging/:slug', status: 500, event: 'request_failed' },
    { route: '/rss.xml', status: 503, event: 'seo_feed_failed' },
  ]);
  assert.deepEqual(errors.map((entry) => entry.requestId), f.entries()
    .filter((entry) => entry.event === 'request_completed').map((entry) => entry.requestId));
});

test('Fastify reply warnings omit the raw URL and exception values', async (t) => {
  const f = await setup((app) => {
    app.get('/logging/:slug', async (_request, reply) => {
      reply.send({ ok: true });
      reply.send({ ok: true });
    });
  });
  t.after(() => f.app.close());

  const response = await f.app.inject('/logging/PRIVATE_SLUG_617?key=PRIVATE_QUERY_617');
  assert.equal(response.statusCode, 200);
  assert.doesNotMatch(f.lines.join(''), /PRIVATE_/);
  const warning = f.entries().find((entry) => entry.event === 'framework_log');
  assert.equal(warning?.level, 40);
  assert.equal(warning.requestId, f.entries().find((entry) => entry.event === 'request_completed')?.requestId);
});

test('block and redirect logs retain their categories without dumping stored content', async (t) => {
  const f = await setup((app) => {
    app.get('/logging/block', async (request) => {
      const registry = { upgrade: () => { throw new BlockMigrationError('PRIVATE_BLOCK_617', 1, { cause: privateError() }); } };
      return upgradeBlocks(registry, [{ type: 'text', version: 1, props: {} }], { entryId: 61701, log: request.log });
    });
    app.get('/logging/redirect', async (request) => resolvePublishedRedirect({
      fromPath: '/private-source', toPath: '/private-target', code: 301, entryId: 61701,
    }, null, false, { locales: ['ru'], defaultLocale: 'ru' }, request.log));
  });
  t.after(() => f.app.close());

  assert.equal((await f.app.inject('/logging/block')).statusCode, 500);
  assert.equal((await f.app.inject('/logging/redirect')).statusCode, 200);
  const events = f.entries().map((entry) => entry.event);
  assert.ok(events.includes('block_migration_failed'));
  assert.ok(events.includes('cms_redirect_rejected'));
  assert.doesNotMatch(f.lines.join(''), /PRIVATE_|61701|private-source|private-target/);
});

test('child bindings cannot add private fields or change the request identifier', async (t) => {
  const f = await setup((app) => {
    app.log.child({ token: 'PRIVATE_TOKEN_617' }).warn('a warning');
    app.get('/logging/:slug', async (request) => {
      const child = request.log.child({ email: 'PRIVATE_MAIL_617', requestId: injectedId, url: request.url });
      (child as typeof child & { setBindings(fields: object): void }).setBindings({ email: 'PRIVATE_617', requestId: injectedId });
      child.child({ body: 'PRIVATE_BODY_617' }).error(privateError());
      child.warn(requestLogFields(request, 'PRIVATE: arbitrary message'));
      return { ok: true };
    });
  });
  t.after(() => f.app.close());
  assert.equal((await f.app.inject('/logging/PRIVATE_SLUG_617')).statusCode, 200);
  assert.doesNotMatch(f.lines.join(''), /PRIVATE|arbitrary message/);
  const [, error, warning, completion] = f.entries();
  assert.equal(error.requestId, completion.requestId);
  assert.equal(warning.requestId, completion.requestId);
  assert.equal(warning.event, 'framework_log');
});

test('explicit log metadata cannot add unrelated fields or override request context', async (t) => {
  const f = await setup((app) => {
    app.get('/logging/:slug', async (request) => {
      const metadata = {
        status: 200,
        route: '/PRIVATE_ROUTE_617',
        event: 'PRIVATE_EVENT_617',
        requestId: injectedId,
        error: privateError(),
      };
      const event = requestLogFields(request, 'test_operation', metadata);
      request.log.info(event, 'PRIVATE_MESSAGE_617');
      return { ok: true };
    });
  });
  t.after(() => f.app.close());

  assert.equal((await f.app.inject('/logging/test')).statusCode, 200);
  assert.doesNotMatch(f.lines.join(''), /PRIVATE_|params|stack|cause/);
  const [event, completion] = f.entries();
  assert.equal(event.event, 'test_operation');
  assert.equal(event.route, '/logging/:slug');
  assert.equal(event.status, 200);
  assert.equal(event.requestId, completion.requestId);
});

test('server startup failure emits a fixed category without the invalid configuration value', () => {
  const child = spawnSync(process.execPath, ['--no-env-file', 'scripts/server.ts'], {
    encoding: 'utf8',
    env: { ...process.env, HOST: '127.0.0.1', PORT: '3000', PUBLIC_ORIGIN: 'http://127.0.0.1:3000',
      DATABASE_URL: 'postgres://synthetic@127.0.0.1:9/no-zveno', TRUST_PROXY: 'PRIVATE_ENV_617' },
  });
  assert.equal(child.status, 1);
  assert.deepEqual(JSON.parse(child.stderr.trim()), { event: 'server_configuration_failed' });
  assert.doesNotMatch(child.stdout + child.stderr, /PRIVATE_ENV_617/);
});
