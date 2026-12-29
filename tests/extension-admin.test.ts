import assert from 'node:assert/strict';
import test from 'node:test';
import { get } from 'svelte/store';
import { adminSources } from '../packages/admin/src/build/registry-source.ts';
import { createApiClient } from '../packages/admin/src/lib/api.ts';
import { loadAdminRegistry, mountExtension, type RuntimeAdmin } from '../packages/admin/src/lib/extensions.ts';
import { canLeave } from '../packages/admin/src/lib/location.ts';
import { matchRoute } from '../packages/admin/src/lib/router.ts';
import { session } from '../packages/admin/src/lib/session.ts';

const generation = '27ff3a59-3516-4442-9fa9-6552f325873f';
const entry = `/_extensions/${generation}/${'a'.repeat(64)}/admin/index.js`;
const module = {
  name: 'notes', label: 'Заметки', entry,
  menu: [
    { label: 'Все', path: 'list', permission: 'notes.read' },
    { label: 'Черновики', path: 'list/drafts', permission: 'notes.edit' },
  ],
  pages: [
    { path: 'list' }, { path: 'list/drafts' },
    { path: 'list/drafts/:id', standalone: true }, { path: 'lists' },
  ],
};
const runtime: RuntimeAdmin = { generation, locale: 'en', modules: [module] };

function fixture(data: RuntimeAdmin = runtime, managed = true) {
  const calls: string[] = [];
  const api = createApiClient({
    getCsrfToken: () => 'token',
    onUnauthenticated: () => assert.fail('Unexpected logout'),
    fetch: (async (input) => {
      calls.push(String(input));
      return Response.json(data, { headers: managed ? { 'X-Zveno-Generation': generation } : {} });
    }) as typeof fetch,
  });
  return { calls, api };
}

test('static boot makes no metadata request, an empty managed registry stays empty', async () => {
  const plain = fixture(runtime, false);
  await plain.api.get('/api/auth/session');
  assert.equal(await loadAdminRegistry(plain.api), null);
  assert.deepEqual(plain.calls, ['/api/auth/session']);
  const managed = fixture({ ...runtime, modules: [] });
  await managed.api.get('/api/auth/session');
  assert.deepEqual(await loadAdminRegistry(managed.api), { pages: [], menuGroups: [] });
  assert.deepEqual(managed.calls, ['/api/auth/session', '/api/extensions/runtime']);
});

test('direct extension routes inherit the longest matching menu permission at a segment boundary', async () => {
  const { api } = fixture();
  await api.get('/api/auth/session');
  const registry = await loadAdminRegistry(api);
  assert.ok(registry);
  const match = matchRoute(registry.pages, '/notes/list/drafts/13');
  assert.equal(match?.route.permission, 'notes.edit');
  assert.equal(match?.route.standalone, true);
  assert.equal(match?.route.page, 'list/drafts/:id');
  assert.deepEqual(match?.params, { id: '13' });
  assert.equal(matchRoute(registry.pages, '/notes/list')?.route.permission, 'notes.read');
  assert.equal(matchRoute(registry.pages, '/notes/lists')?.route.permission, undefined);
  assert.deepEqual(registry.menuGroups[0].items[0], {
    label: 'Все', href: '/admin/notes/list', permission: 'notes.read',
  });
});

test('only the approved local entry for the session generation can be mounted', async () => {
  for (const invalid of [
    `https://example.test${entry}`, `/${entry}`, entry + '?foo=1', entry + '#x',
    entry.replace('/admin/', '/assets/../admin/'), entry.replace('index.js', 'other.js'),
    entry.replace('a'.repeat(64), 'A'.repeat(64)), entry.replace(generation, 'unexpected'),
  ]) {
    const { api } = fixture({ ...runtime, modules: [{ ...module, entry: invalid }] });
    await api.get('/api/auth/session');
    await assert.rejects(loadAdminRegistry(api), /Invalid admin entry/, invalid);
  }
  for (const data of [
    { ...runtime, generation: 'c180ef64-607d-4486-a4b3-e6489595a53a' },
    { ...runtime, modules: [module, module] },
    { ...runtime, modules: [{ ...module, pages: [...module.pages, { path: '../login' }] }] },
  ]) {
    const { api } = fixture(data);
    await api.get('/api/auth/session');
    await assert.rejects(loadAdminRegistry(api));
  }
});

test('the publisher and shell reject the same malformed menu and page metadata', async () => {
  const first = module.menu[0];
  for (const invalid of [
    { menu: [first, { ...first, label: 'Копия' }] },
    { label: 17 },
    { menu: [{ ...first, label: null }] },
    { menu: [{ ...first, permission: '' }] },
    { menu: [{ ...first, permission: true }] },
    { pages: [{ path: 'list', standalone: 'false' }, ...module.pages.slice(1)] },
  ]) {
    const broken = { ...module, ...invalid } as typeof module;
    const { api } = fixture({ ...runtime, modules: [broken] });
    await api.get('/api/auth/session');
    await assert.rejects(loadAdminRegistry(api));
    assert.throws(() => adminSources([{
      name: broken.name,
      admin: {
        group: { label: broken.label }, menu: broken.menu,
        pages: broken.pages.map(page => ({ ...page, component: '/abs/Page.svelte' })),
      },
    }]), JSON.stringify(invalid));
  }
});

test('unauthenticated or forbidden pages do not import code, including after a role change', async () => {
  const { api } = fixture();
  await api.get('/api/auth/session');
  const registry = await loadAdminRegistry(api);
  const target = {} as HTMLElement;
  const signal = new AbortController().signal;
  const closed = registry!.pages[2];
  const open = registry!.pages[3];
  const fail = async () => assert.fail('Unexpected import');
  await assert.rejects(mountExtension(target, open, {}, signal, fail), { status: 403 });
  const viewer = {
    user: { id: 1, email: 'demo@example.test', role: 'editor' as const, permissions: ['notes.read'] },
    csrfToken: 'private',
  };
  session.set(viewer);
  try {
    await assert.rejects(mountExtension(target, closed, {}, signal, fail), { status: 403 });
    await assert.rejects(mountExtension(target, registry!.pages[0], {}, signal, async () => {
      session.set({ ...viewer, user: { ...viewer.user, permissions: [] } });
      return { mount: () => assert.fail('Unexpected mount') };
    }), { status: 403 });
  } finally { session.set(null); }
});

test('mount passes the host services, releases guards and disposes a late result exactly once', async () => {
  const { api } = fixture();
  await api.get('/api/auth/session');
  const registry = await loadAdminRegistry(api);
  const page = registry!.pages[2];
  const controller = new AbortController();
  const target = {} as HTMLElement;
  let disposed = 0;
  let started = false;
  session.set({
    user: { id: 1, email: 'demo@example.test', role: 'editor', permissions: ['notes.edit'] },
    csrfToken: 'private',
  });
  try {
    await mountExtension(target, page, { id: '13' }, controller.signal, async url => {
      assert.equal(url, entry);
      return {
        async mount(node, context) {
          started = true;
          assert.equal(node, target);
          assert.equal(context.version, '0.1.0');
          assert.equal(context.locale, 'en');
          assert.equal(context.page, 'list/drafts/:id');
          assert.deepEqual(context.params, { id: '13' });
          assert.deepEqual(get(context.session), { user: get(session)?.user });
          assert.equal(typeof context.api.put, 'function');
          context.setNavigationGuard(() => false);
          assert.equal(canLeave('/admin/media'), false);
          controller.abort();
          assert.equal(canLeave('/admin/media'), true);
          return () => { disposed++; };
        },
      };
    });
    controller.abort();
    assert.equal(started, true);
    assert.equal(disposed, 1);
    await assert.rejects(mountExtension(target, page, {}, new AbortController().signal,
      async () => ({ mount: () => undefined })), /dispos/i);
  } finally { session.set(null); }
});
