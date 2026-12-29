import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PermissionRegistry } from '../packages/kernel/src/auth/permissions.ts';
import {
  ApiError,
  defineModule,
  type ModuleDefinition,
  isRole,
  roleAtLeast,
} from '../packages/module-kit/src/index.ts';

const notes = defineModule({
  name: 'notes',
  version: '0.0.1',
  permissions: [
    { name: 'notes.edit', minRole: 'author' },
    { name: 'notes.publish', minRole: 'editor' },
  ],
});

test('orders roles author < editor < admin', () => {
  assert.equal(roleAtLeast('admin', 'editor'), true);
  assert.equal(roleAtLeast('editor', 'editor'), true);
  assert.equal(roleAtLeast('author', 'editor'), false);
  assert.equal(isRole('editor'), true);
  assert.equal(isRole('root'), false);
  assert.equal(isRole(undefined), false);
});

test('grants module permissions by minimal role', () => {
  const registry = new PermissionRegistry([notes], []);
  assert.deepEqual(registry.forRole('author'), ['notes.edit']);
  assert.deepEqual(registry.forRole('editor'), ['notes.edit', 'notes.publish']);
  assert.deepEqual(registry.forRole('admin'), ['notes.edit', 'notes.publish']);
  assert.equal(registry.allows('author', 'notes.publish'), false);
  assert.equal(registry.allows('admin', 'notes.unknown'), false);
  assert.equal(registry.has('notes.edit'), true);
});

test('rejects duplicate permission names and unknown roles', () => {
  const clash = defineModule({
    name: 'clash',
    version: '0.0.1',
    permissions: [{ name: 'notes.edit', minRole: 'admin' }],
  });
  assert.throws(() => new PermissionRegistry([notes, clash]), /Duplicate permission: notes\.edit/);
  assert.throws(() => defineModule({
    name: 'bad',
    version: '0.0.1',
    permissions: [{ name: 'bad.do', minRole: 'root' as 'admin' }],
  }), /Invalid role/);
});

test('ApiError carries status, code and field messages', () => {
  const error = new ApiError(409, 'conflict', 'Адрес занят.', { slug: 'Адрес занят.' });
  assert.equal(error.status, 409);
  assert.equal(error.code, 'conflict');
  assert.equal(error.message, 'Адрес занят.');
  assert.deepEqual(error.fields, { slug: 'Адрес занят.' });
  assert.ok(error instanceof Error);
});

test('role comparison fails closed for unknown roles', () => {
  assert.equal(roleAtLeast('admin', 'root' as 'admin'), false);
  assert.equal(roleAtLeast('root' as 'admin', 'author'), false);
  assert.equal(roleAtLeast('root' as 'admin', 'root' as 'admin'), false);
});

test('registry validates permissions of modules built without defineModule', () => {
  const raw = (permissions: unknown) => ({ name: 'raw', version: '0.0.1', permissions }) as unknown as ModuleDefinition;
  assert.throws(
    () => new PermissionRegistry([raw([{ name: 'raw.do', minRole: 'root' }])]),
    /Invalid role.*raw\.do|raw\.do.*Invalid role/,
  );
  assert.throws(
    () => new PermissionRegistry([raw([{ name: 'raw.do' }])]),
    /Invalid role/,
  );
  assert.throws(
    () => new PermissionRegistry([raw([{ name: '', minRole: 'author' }])]),
    /Permission name/,
  );
  assert.throws(
    () => new PermissionRegistry([raw([{ minRole: 'author' }])]),
    /Permission name/,
  );
});

test('registers kernel media permissions and rejects duplicates of them', () => {
  const registry = new PermissionRegistry([notes]);
  assert.equal(registry.allows('author', 'media.upload'), true);
  assert.equal(registry.allows('author', 'media.edit'), false);
  assert.equal(registry.allows('editor', 'media.edit'), true);
  assert.equal(registry.allows('author', 'media.delete'), false);
  assert.equal(registry.allows('editor', 'media.delete'), true);
  const clash = defineModule({
    name: 'clash',
    version: '0.0.1',
    permissions: [{ name: 'media.upload', minRole: 'admin' }],
  });
  assert.throws(() => new PermissionRegistry([clash]), /Duplicate permission: media\.upload/);
});

test('a site without a theme host keeps theme permissions reserved but out of the admin session', () => {
  const permissions = new PermissionRegistry([], undefined, { themesAvailable: false, themeInstallSince: 0 });
  assert.equal(permissions.has('themes.manage'), true);
  const grants = permissions.forRole('admin', new Date());
  assert.ok(grants.includes('site.manage') && grants.includes('media.upload'));
  assert.ok(!grants.some(name => name.startsWith('themes.')));
});

test('theme code permission requires operator opt-in and a fresh owner session', () => {
  const permissions = new PermissionRegistry([]);
  assert.equal(permissions.has('themes.install'), true);
  assert.equal(permissions.allows('admin', 'themes.manage'), true);
  assert.equal(permissions.allows('admin', 'themes.install'), false);
  assert.equal(permissions.forRole('admin').includes('themes.install'), false);
  const current = new Date('2026-02-01T10:00:00Z');
  const owner = { id: 1, email: 'owner@example.test', role: 'admin' as const, ownerEpoch: randomUUID() };
  assert.ok(!permissions.forSession(owner, current).includes('themes.install'));
  const unavailable = new PermissionRegistry([], undefined, { themesAvailable: false, themeInstallSince: 0 });
  assert.ok(!unavailable.forSession(owner, current).includes('themes.install'));
  const enabled = new PermissionRegistry([], undefined, { themeInstallSince: current.getTime() });
  assert.equal(enabled.allows('admin', 'themes.install'), false);
  assert.equal(enabled.allows('admin', 'themes.install', new Date(current.getTime() - 1)), false);
  for (const role of ['author', 'editor', 'admin'] as const) {
    assert.equal(enabled.allows(role, 'themes.install', current), false);
    assert.equal(enabled.forRole(role, current).includes('themes.install'), false);
    assert.equal(enabled.forSession({ ...owner, role }, current).includes('themes.install'), role === 'admin');
  }
  assert.equal(enabled.forSession(owner, new Date(current.getTime() - 1)).includes('themes.install'), false);
  const clash = defineModule({
    name: 'clash', version: '0.0.1', permissions: [{ name: 'themes.install', minRole: 'author' }],
  });
  assert.throws(() => new PermissionRegistry([clash]), /Duplicate permission: themes\.install/);
});
