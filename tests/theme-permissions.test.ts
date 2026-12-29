import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import type { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { startupThemes } from '../packages/kernel/src/themes/bootstrap.ts';
import { MemoryThemeStore } from '../packages/kernel/src/themes/store.ts';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';
import { createTestApp } from './helpers/app.ts';
import { multipart } from './helpers/multipart.ts';
import { zip } from './helpers/zip.ts';

const base = themeManifestSchema.parse(JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8')));
const render = 'export function render() { return { head: "", body: "ok" }; }';
const bundle = (code: string, version = '2.0.0-rc.1') => zip([
  { name: 'theme.json', data: JSON.stringify({ ...base, name: 'plain', version }) },
  { name: 'server/index.js', data: code },
]);

async function fixture(t: TestContext, mode: 'default' | 'enabled' | 'pinned',
  options: { authStore?: MemoryAuthStore; assignOwner?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'zveno-theme-permissions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const builtinDir = join(root, 'image', 'default');
  await mkdir(join(builtinDir, 'server'), { recursive: true });
  await mkdir(join(builtinDir, 'assets'));
  await writeFile(join(builtinDir, 'theme.json'), JSON.stringify(base));
  await writeFile(join(builtinDir, 'server/index.js'), render);
  await writeFile(join(builtinDir, 'assets/probe.css'), 'body{}');
  const marker = join(root, 'imported');
  const archive = bundle(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, "loaded"); ${render}`);
  const settings = { THEMES_DIR: join(root, 'volume'), BUILTIN_THEME_DIR: builtinDir };
  const config = await startupThemes(readRuntimeEnv({
    ...settings, THEME_PIN: mode === 'pinned' ? 'builtin' : '', THEME_CODE_INSTALL: mode === 'enabled' ? '1' : '',
  }));
  const store = new MemoryThemeStore();
  const lines: string[] = [];
  const { app, login, store: accounts } = await createTestApp({
    now: () => new Date('2026-02-01T10:00:00Z'), authStore: options.authStore,
    modules: [], themes: { ...config, store }, logger: { stream: { write(line: string) { lines.push(line); } } },
  });
  t.after(() => app.close());
  if (options.assignOwner) accounts.users.find(user => user.id === 1)!.ownerEpoch = randomUUID();
  const admin = await login('admin@zveno.local');
  const install = (headers = admin.headers, data = archive) => {
    const form = multipart([{ name: 'file', filename: 'PRIVATE_FILENAME.zip', type: 'application/zip', data }]);
    return app.inject({ method: 'POST', url: '/api/themes', headers: { ...headers, 'content-type': form.contentType }, payload: form.payload });
  };
  const events = () => lines.map(line => JSON.parse(line)).filter(entry => entry.event === 'theme.code');
  return { app, admin, login, install, archive, marker, store, events, accounts, themesDir: settings.THEMES_DIR };
}

test('operator opt-in alone cannot grant theme code access to an administrator', async t => {
  const { app, admin, login, install, marker, accounts } = await fixture(t, 'enabled');
  assert.ok(admin.user.permissions.includes('themes.manage'));
  assert.ok(!admin.user.permissions.includes('themes.install'));
  assert.equal((await install()).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/themes/default', headers: admin.headers })).statusCode, 403);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  const email = 'owner@zveno.local';
  accounts.users.push({ ...accounts.users[0], id: 6, email, ownerEpoch: randomUUID() });
  const owner = await login(email);
  assert.equal((await install(owner.headers)).statusCode, 201);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/themes/plain', headers: admin.headers })).statusCode, 403);
  assert.equal((await install()).statusCode, 403);
  delete accounts.users.find(user => user.id === owner.user.id)!.ownerEpoch;
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/themes/plain', headers: owner.headers })).statusCode, 401);
});

for (const [action, change, status] of [
  ['install', 'revoked', 401],
  ['remove', 'revoked', 401],
  ['install', 'different user', 403],
  ['install', 'lost permission', 403],
  ['install', 'unavailable', 503],
] as const) {
  test(`theme ${action} rechecks the owner session inside the host lock (${change})`, async t => {
    const { app, admin, install, store, accounts, marker, events, themesDir } =
      await fixture(t, 'enabled', { assignOwner: true });
    if (action === 'remove') assert.equal((await install()).statusCode, 201);
    const before = await store.get('plain');
    const get = store.get.bind(store);
    let pause!: () => void;
    let resume!: () => void;
    const reading = new Promise<void>(resolve => { pause = resolve; });
    const waiting = new Promise<void>(resolve => { resume = resolve; });
    store.get = async name => {
      if (name === 'plain') {
        pause();
        await waiting;
      }
      return get(name);
    };
    const pending = Promise.resolve(action === 'install' ? install() :
      app.inject({ method: 'DELETE', url: '/api/themes/plain', headers: admin.headers }));
    await reading;
    // The request passed onRequest, and install has already extracted the ZIP.
    if (change === 'revoked') delete accounts.users[0].ownerEpoch;
    const lookup = accounts.findSession.bind(accounts);
    accounts.findSession = async token => {
      if (change === 'unavailable') throw new Error('PRIVATE_SESSION_FAILURE');
      const session = await lookup(token);
      if (session && change === 'different user') session.user.id++;
      if (session && change === 'lost permission') delete session.user.ownerEpoch;
      return session;
    };
    resume();
    const response = await pending;
    assert.equal(response.statusCode, status, response.body);
    assert.doesNotMatch(response.body, /PRIVATE_SESSION_FAILURE/);
    assert.deepEqual(await get('plain'), before);
    assert.ok(!(await readdir(themesDir)).some(name => name.startsWith('.staging-')));
    const installed = join(themesDir, 'plain', '2.0.0-rc.1', 'server', 'index.js');
    if (action === 'install') {
      await assert.rejects(access(marker), { code: 'ENOENT' });
      await assert.rejects(access(installed), { code: 'ENOENT' });
    } else await access(installed);
    const audit = events().filter(event => event.action === action);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorId, admin.user.id);
    assert.equal(audit[0].status, status);
    assert.equal(audit[0].result, status === 503 ? 'failure' : 'denied');
  });
}

test('a case-only version change cannot replace or remove the installed theme directory', async t => {
  const { admin, install, store, themesDir, marker } = await fixture(t, 'enabled', { assignOwner: true });
  const version = '2.0.0-RC.1';
  assert.equal((await install(admin.headers, bundle(render, version))).statusCode, 201);
  const record = await store.get('plain');
  const conflict = await install(); // 2.0.0-rc.1
  const directory = join(themesDir, 'plain');
  assert.deepEqual(await readdir(directory), [version]);
  assert.equal(await readFile(join(directory, version, 'server', 'index.js'), 'utf8'), render);
  assert.deepEqual(await store.get('plain'), record);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  assert.equal(conflict.statusCode, 409);
});

for (const operation of ['install', 'upgrade'] as const) {
  test(`theme ${operation} rolls back if the owner session expires after the runtime copy`, async t => {
    const { app, admin, install, store, accounts, marker, themesDir } = await fixture(t, 'enabled', { assignOwner: true });
    const previous = join(themesDir, 'plain', '1.0.0', 'server', 'index.js');
    if (operation === 'upgrade') {
      assert.equal((await install(admin.headers, bundle(render, '1.0.0'))).statusCode, 201);
      assert.equal((await app.inject({ method: 'POST', url: '/api/themes/plain/activate', headers: admin.headers })).statusCode, 200);
    }
    const record = await store.get('plain');
    const active = await store.getSetting('theme.active');
    const entries = (await readdir(themesDir)).sort();
    const runtime = join(themesDir, '.runtime');
    const copies = (await readdir(runtime)).sort();
    const lookup = accounts.findSession.bind(accounts);
    accounts.findSession = async token => {
      const copy = (await readdir(runtime)).find(name => !copies.includes(name));
      if (copy) {
        await access(join(runtime, copy, 'server', 'index.js'));
        delete accounts.users[0].ownerEpoch;
      }
      return lookup(token);
    };
    const response = await install();
    assert.equal(response.statusCode, 401, response.body);
    await assert.rejects(access(marker), { code: 'ENOENT' });
    await assert.rejects(access(join(themesDir, 'plain', '2.0.0-rc.1')), { code: 'ENOENT' });
    assert.deepEqual((await readdir(themesDir)).sort(), entries);
    assert.deepEqual((await readdir(runtime)).sort(), copies);
    assert.deepEqual(await store.get('plain'), record);
    assert.deepEqual(await store.getSetting('theme.active'), active);
    if (operation === 'upgrade') assert.equal(await readFile(previous, 'utf8'), render);
  });
}

test('enabling installation on restart requires a fresh login, even after renewing an older owner session', async t => {
  const before = await createTestApp({ modules: [], now: () => new Date('2026-01-30T10:00:00Z') });
  before.store.users[0].ownerEpoch = randomUUID();
  const previous = await before.login('admin@zveno.local');
  await before.app.close();
  const { app, admin, install, marker } = await fixture(t, 'enabled', { authStore: before.store });
  const session = await app.inject({ url: '/api/auth/session', headers: previous.headers });
  assert.equal(session.statusCode, 200);
  assert.ok(session.headers['set-cookie'], 'the old session was renewed');
  assert.ok(session.json().user.permissions.includes('themes.manage'));
  assert.ok(!session.json().user.permissions.includes('themes.install'));
  assert.equal((await install(previous.headers)).statusCode, 403);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  assert.ok(admin.user.permissions.includes('themes.install'));
  assert.equal((await install(admin.headers)).statusCode, 201);
});

for (const mode of ['default', 'pinned'] as const) {
  test(`${mode}: admins can change appearance, but ZIP and removal are denied before import`, async t => {
    const { app, admin, install, marker, store, events } = await fixture(t, mode, { assignOwner: true });
    const { headers, user } = admin;
    assert.ok(user.permissions.includes('themes.manage'));
    assert.ok(!user.permissions.includes('themes.install'));
    const listing = await app.inject({ url: '/api/themes?theme=default', headers });
    assert.equal(listing.json().pinned, mode === 'pinned');
    assert.equal(listing.cookies.some(cookie => cookie.name === 'zveno_theme_preview'), mode !== 'pinned');
    const upload = await install();
    assert.equal(upload.statusCode, 403, upload.body);
    await assert.rejects(access(marker), { code: 'ENOENT' });
    assert.equal(await store.get('plain'), null);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/themes/default', headers })).statusCode, 403);
    const denied = events();
    assert.deepEqual(denied.map(({ actorId, result, action, status, sha256 }) => [actorId, result, action, status, sha256]), [
      [user.id, 'denied', 'install', 403, null], [user.id, 'denied', 'remove', 403, null],
    ]);
    const invalidBody = await app.inject({
      method: 'POST', url: '/api/themes', headers: { ...headers, 'content-type': 'application/json' }, payload: '{',
    });
    assert.equal(invalidBody.statusCode, 403, 'permission must be checked before parsing the body');
    const result = await app.inject({
      method: 'PUT', url: '/api/themes/default/settings', headers, payload: { values: { accent: '#123456' } },
    });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(result.json().values.accent, '#123456');
    assert.equal((await app.inject(`/themes/default/${base.version}/assets/probe.css`)).body, 'body{}');
    const activate = await app.inject({ method: 'POST', url: '/api/themes/default/activate', headers });
    assert.equal(activate.statusCode, mode === 'pinned' ? 403 : 200);
  });
}

test('operator opt-in permits the owner and audits the actor, outcome and ZIP digest, including failures', async t => {
  const { app, admin, login, install, archive, marker, events } = await fixture(t, 'enabled', { assignOwner: true });
  assert.ok(admin.user.permissions.includes('themes.install'));
  const editor = await login('editor@zveno.local');
  assert.equal((await install(editor.headers)).statusCode, 403);
  const headers = { ...admin.headers, 'x-csrf-token': 'invalid' };
  assert.equal((await install(headers)).statusCode, 403);
  await assert.rejects(access(marker), { code: 'ENOENT' });
  const bad = bundle('throw new Error("PRIVATE_IMPORT_ERROR");');
  assert.equal((await install(admin.headers, bad)).statusCode, 400);
  const response = await install();
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(await readFile(marker, 'utf8'), 'loaded');
  assert.equal((await install()).statusCode, 409);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/themes/plain', headers: admin.headers })).statusCode, 204);
  const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  const audit = events();
  assert.deepEqual(audit.map(({ actorId, result, action, status, theme, version, sha256 }) =>
    [actorId, result, action, status, theme, version, sha256]), [
    [editor.user.id, 'denied', 'install', 403, null, null, null],
    [admin.user.id, 'denied', 'install', 403, null, null, null],
    [admin.user.id, 'failure', 'install', 400, 'plain', '2.0.0-rc.1', sha256(bad)],
    [admin.user.id, 'success', 'install', 201, 'plain', '2.0.0-rc.1', sha256(archive)],
    [admin.user.id, 'failure', 'install', 409, 'plain', '2.0.0-rc.1', sha256(archive)],
    [admin.user.id, 'success', 'remove', 204, 'plain', '2.0.0-rc.1', null],
  ]);
  assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_|@zveno|zveno_session/);
});

for (const action of ['install', 'remove'] as const) {
  for (const fail of [false, true]) {
    test(`theme audit records one ${action} ${fail ? 'failure' : 'success'} after client disconnect`, async t => {
      const { app, store, admin, archive, install, events } = await fixture(t, 'enabled', { assignOwner: true });
      if (action === 'remove') assert.equal((await install()).statusCode, 201);
      // A real ServerResponse never finishes on a lost socket. app.inject() would emit finish.
      const socket = new Socket();
      const request = new IncomingMessage(socket);
      request.method = action === 'remove' ? 'DELETE' : 'POST';
      request.url = action === 'remove' ? '/api/themes/plain' : '/api/themes';
      request.headers = { ...admin.headers, host: 'local.test' };
      const form = multipart([{ name: 'file', filename: 'theme.zip', type: 'application/zip', data: archive }]);
      if (action === 'install') {
        request.headers['content-type'] = form.contentType;
        request.headers['content-length'] = String(form.payload.length);
      }
      request.complete = true;
      const response = new ServerResponse(request);
      response.assignSocket(socket);
      let finished!: () => void;
      const operation = new Promise<void>(resolve => { finished = resolve; });
      const disconnect = async (commit: () => Promise<void>) => {
        response.destroy();
        await nextTurn();
        try {
          if (fail) throw new Error('PRIVATE_STORE_ERROR');
          await commit();
        } finally { finished(); }
      };
      const remove = store.remove.bind(store);
      const upsert = store.upsert.bind(store);
      store.remove = name => disconnect(() => remove(name));
      store.upsert = record => disconnect(() => upsert(record));
      app.server.emit('request', request, response);
      if (action === 'install') request.push(form.payload);
      request.push(null);
      await operation;
      // Activation uses the same host lock and waits for the earlier operation's cleanup.
      await app.inject({ method: 'POST', url: '/api/themes/default/activate', headers: admin.headers });
      await nextTurn();
      assert.equal(!!await store.get('plain'), action === 'remove' ? fail : !fail);
      const audit = events().filter(event => event.action === action);
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actorId, admin.user.id);
      assert.equal(audit[0].theme, 'plain');
      assert.equal(audit[0].version, '2.0.0-rc.1');
      assert.equal(audit[0].result, fail ? 'failure' : 'success');
      assert.equal(audit[0].sha256, action === 'install' ? createHash('sha256').update(archive).digest('hex') : null);
    });
  }
}
