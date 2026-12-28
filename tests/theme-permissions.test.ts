import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
const bundle = (code: string) => zip([
  { name: 'theme.json', data: JSON.stringify({ ...base, name: 'plain', version: '2.0.0-rc.1' }) },
  { name: 'server/index.js', data: code },
]);

async function fixture(t: TestContext, mode: 'default' | 'enabled' | 'pinned', authStore?: MemoryAuthStore) {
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
  const { app, login } = await createTestApp({
    now: () => new Date('2026-02-01T10:00:00Z'), authStore,
    modules: [], themes: { ...config, store }, logger: { stream: { write(line: string) { lines.push(line); } } },
  });
  t.after(() => app.close());
  const admin = await login('admin@zveno.local');
  const install = (headers = admin.headers, data = archive) => {
    const form = multipart([{ name: 'file', filename: 'PRIVATE_FILENAME.zip', type: 'application/zip', data }]);
    return app.inject({ method: 'POST', url: '/api/themes', headers: { ...headers, 'content-type': form.contentType }, payload: form.payload });
  };
  const events = () => lines.map(line => JSON.parse(line)).filter(entry => entry.event === 'theme.code');
  return { app, admin, login, install, archive, marker, store, events };
}

test('enabling installation on restart requires a fresh login, even after renewing an older admin session', async t => {
  const before = await createTestApp({ modules: [], now: () => new Date('2026-01-30T10:00:00Z') });
  const previous = await before.login('admin@zveno.local');
  await before.app.close();
  const { app, admin, install, marker } = await fixture(t, 'enabled', before.store);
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
    const { app, admin, install, marker, store, events } = await fixture(t, mode);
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

test('operator opt-in permits only admins and audits the actor, outcome and ZIP digest, including failures', async t => {
  const { app, admin, login, install, archive, marker, events } = await fixture(t, 'enabled');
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
      const { app, store, admin, archive, install, events } = await fixture(t, 'enabled');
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
