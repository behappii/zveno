import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiFailure, createApiClient } from '../packages/admin/src/lib/api.ts';
import { plural, relativeDate } from '../packages/admin/src/lib/format.ts';
import { defaultAlt, formatSize, mediaCaption, thumbnailUrl, uploadLabel, type MediaItem } from '../packages/admin/src/lib/media.ts';
import { adminPath, matchRoute, safeReturnPath } from '../packages/admin/src/lib/router.ts';
import { loginErrorMessage } from '../packages/admin/src/lib/login-error.ts';
import { isSignOutConfirmed } from '../packages/admin/src/lib/signout.ts';
import { can } from '../packages/admin/src/lib/session.ts';
import { allowNavigation, canLeave, historyRestore, setNavigationGuard } from '../packages/admin/src/lib/location.ts';

test('strips the admin prefix', () => {
  assert.equal(adminPath('/admin'), '/');
  assert.equal(adminPath('/admin/'), '/');
  assert.equal(adminPath('/admin/login'), '/login');
  assert.equal(adminPath('/admin/cms/list/42/'), '/cms/list/42');
  assert.equal(adminPath('/administrator'), '/administrator');
});

test('matches routes, preferring exact segments over parameters', () => {
  const routes = [
    { pattern: '/cms/list/:id', name: 'item' },
    { pattern: '/cms/list/new', name: 'new' },
    { pattern: '/cms/list', name: 'list' },
  ];
  assert.equal(matchRoute(routes, '/cms/list')?.route.name, 'list');
  assert.equal(matchRoute(routes, '/cms/list/new')?.route.name, 'new');
  assert.deepEqual(matchRoute(routes, '/cms/list/42'), { route: routes[0], params: { id: '42' } });
  assert.deepEqual(matchRoute(routes, '/cms/list/a%20b')?.params, { id: 'a b' });
  assert.equal(matchRoute(routes, '/cms/list/42/extra'), null);
  assert.equal(matchRoute(routes, '/cms'), null);
  assert.equal(matchRoute(routes, '/cms/list/%E0%A4%A'), null, 'битая кодировка не роняет приложение');
});

test('returns only to internal admin pages after login', () => {
  assert.equal(safeReturnPath('/admin/cms/list?page=2'), '/admin/cms/list?page=2');
  for (const value of [
    null, '', '/admin/login', '/admin/login?next=/admin', 'https://evil.example/admin/',
    '//evil.example/admin/', '/blog', '/admin/../blog', '/admin\\evil', 'javascript:alert(1)',
    '/admin/%2e%2e/blog', '/admin/.%2E/blog', '/admin/%2E%2E/%2E%2E/etc', '/admin/..%2fblog',
    '/admin/%5cevil', '/admin/login/', '/admin/login#x', '/admin/login/?x=1', '/admin', '/admin/',
    '/admin/%E0%A4%A',
  ]) {
    assert.equal(safeReturnPath(value), null, String(value));
  }
  assert.equal(safeReturnPath('/admin/cms/list?q=a..b'), '/admin/cms/list?q=a..b');
  assert.equal(safeReturnPath('/admin/cms/list/42#frag'), '/admin/cms/list/42');
  assert.equal(safeReturnPath('/admin/cms/./list'), '/admin/cms/list');
});

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status, headers: { 'content-type': 'application/json', ...headers },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

test('api client sends the CSRF token only with mutations and a body only when given', async () => {
  const { fetch, calls } = fakeFetch(200, { ok: true });
  const api = createApiClient({ fetch, getCsrfToken: () => 'csrf-1', onUnauthenticated: () => {} });
  assert.deepEqual(await api.get('/api/x'), { ok: true });
  await api.post('/api/x', { a: 1 });
  await api.post('/api/x/publish');
  await api.patch('/api/x/1', { b: 2 });

  const headers = (index: number) => calls[index].init.headers as Record<string, string>;
  assert.equal(headers(0)['X-CSRF-Token'], undefined);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(headers(1)['X-CSRF-Token'], 'csrf-1');
  assert.equal(headers(1)['Content-Type'], 'application/json');
  assert.equal(calls[1].init.body, '{"a":1}');
  assert.equal(calls[1].init.credentials, 'same-origin');
  // Пустое тело с Content-Type: application/json сервер отклоняет.
  assert.equal(headers(2)['Content-Type'], undefined);
  assert.equal(calls[2].init.body, undefined);
  assert.equal(calls[3].init.method, 'PATCH');
});

test('api client turns error answers into ApiFailure', async () => {
  let signedOut = 0;
  const failing = (status: number, body: unknown, headers?: Record<string, string>) => createApiClient({
    fetch: fakeFetch(status, body, headers).fetch,
    getCsrfToken: () => null,
    onUnauthenticated: () => { signedOut++; },
  });
  const failure = async (action: Promise<unknown>) => {
    try {
      await action;
    } catch (error) {
      assert.ok(error instanceof ApiFailure, String(error));
      return error;
    }
    throw new Error('expected a failure');
  };

  const conflict = await failure(failing(409, {
    error: { code: 'conflict', message: 'Адрес занят.', fields: { slug: 'Адрес занят.' } },
  }).post('/api/x', {}));
  assert.deepEqual([conflict.status, conflict.code, conflict.message], [409, 'conflict', 'Адрес занят.']);
  assert.deepEqual(conflict.fields, { slug: 'Адрес занят.' });

  const limited = await failure(failing(429, {
    error: { code: 'rate_limited', message: 'Слишком много попыток.' },
  }, { 'retry-after': '840' }).post('/api/auth/login', {}));
  assert.equal(limited.retryAfter, 840);

  await failure(failing(401, { error: { code: 'unauthenticated', message: 'Войдите.' } }).get('/api/cms/x'));
  assert.equal(signedOut, 1, '401 на обычном маршруте завершает сессию в интерфейсе');
  await failure(failing(401, { error: { code: 'unauthenticated', message: 'Неверная почта или пароль' } })
    .post('/api/auth/login', {}));
  assert.equal(signedOut, 1, 'неверный пароль на входе — не потеря сессии');

  const html = await failure(createApiClient({
    fetch: (async () => new Response('<html>502</html>', { status: 502 })) as unknown as typeof fetch,
    getCsrfToken: () => null, onUnauthenticated: () => {},
  }).get('/api/x'));
  assert.equal(html.status, 502);
  assert.equal(html.code, 'unknown');

  const offline = await failure(createApiClient({
    fetch: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch,
    getCsrfToken: () => null, onUnauthenticated: () => {},
  }).get('/api/x'));
  assert.equal(offline.status, 0);
  assert.equal(offline.code, 'network');

  const empty = createApiClient({
    fetch: (async () => new Response(null, { status: 204 })) as unknown as typeof fetch,
    getCsrfToken: () => null, onUnauthenticated: () => {},
  });
  assert.equal(await empty.delete('/api/x/1'), undefined);
});

test('formats dates the way the design system asks', () => {
  const now = new Date(2026, 9, 13, 18, 0);
  assert.equal(relativeDate(new Date(2026, 9, 13, 15, 20), now), 'сегодня, 15:20');
  assert.equal(relativeDate(new Date(2026, 9, 13, 0, 5), now), 'сегодня, 00:05');
  assert.equal(relativeDate(new Date(2026, 9, 12, 23, 59), now), 'вчера');
  assert.equal(relativeDate(new Date(2026, 9, 2, 9, 0), now), '2 окт.');
  assert.equal(relativeDate(new Date(2026, 4, 7, 9, 0), now), '7 мая');
  assert.equal(relativeDate(new Date(2025, 11, 31, 9, 0), now), '31 дек. 2025');
  assert.equal(relativeDate(new Date(2026, 9, 13, 15, 20).toISOString(), now), 'сегодня, 15:20');
  assert.equal(relativeDate('не дата', now), '');
});

test('picks Russian plural forms', () => {
  const forms = ['запись', 'записи', 'записей'] as const;
  assert.equal(plural(1, forms), '1 запись');
  assert.equal(plural(3, forms), '3 записи');
  assert.equal(plural(6, forms), '6 записей');
  assert.equal(plural(11, forms), '11 записей');
  assert.equal(plural(21, forms), '21 запись');
  assert.equal(plural(112, forms), '112 записей');
  assert.equal(plural(0, forms), '0 записей');
});

test('checks permissions of the signed-in user', () => {
  assert.equal(can({ permissions: ['a.edit'] }, 'a.edit'), true);
  assert.equal(can({ permissions: ['a.edit'] }, 'a.publish'), false);
  assert.equal(can(null, 'a.edit'), false);
});

test('sign-out counts as confirmed only for a missing session', () => {
  assert.equal(isSignOutConfirmed(new ApiFailure(401, 'unauthenticated', 'x')), true);
  assert.equal(isSignOutConfirmed(new ApiFailure(403, 'csrf_failed', 'x')), false);
  assert.equal(isSignOutConfirmed(new ApiFailure(0, 'network', 'x')), false);
  assert.equal(isSignOutConfirmed(new Error('x')), false);
});

test('explains login failures to a person', () => {
  const limited = (seconds?: number) => loginErrorMessage(
    new ApiFailure(429, 'rate_limited', 'raw', { retryAfter: seconds }),
  );
  assert.equal(limited(60), 'Слишком много попыток. Повторите через 1 минуту');
  assert.equal(limited(120), 'Слишком много попыток. Повторите через 2 минуты');
  assert.equal(limited(300), 'Слишком много попыток. Повторите через 5 минут');
  assert.equal(limited(900), 'Слишком много попыток. Повторите через 15 минут');
  assert.equal(limited(1260), 'Слишком много попыток. Повторите через 21 минуту');
  assert.equal(limited(5), 'Слишком много попыток. Повторите через 1 минуту');
  assert.equal(limited(undefined), 'Слишком много попыток. Повторите через 1 минуту');

  const address = loginErrorMessage(new ApiFailure(403, 'csrf_failed', 'raw server text'));
  assert.match(address, /другому адресу|по адресу/);
  assert.doesNotMatch(address, /raw server text/);
  assert.equal(loginErrorMessage(new ApiFailure(400, 'validation_failed', 'x')), 'Введите почту и пароль.');
  assert.equal(loginErrorMessage(new ApiFailure(401, 'unauthenticated', 'Неверная почта или пароль')), 'Неверная почта или пароль');
  assert.equal(loginErrorMessage(new Error('boom')), 'Не удалось войти. Повторите попытку.');
});

test('navigation guard decides whether to leave the page', () => {
  assert.equal(allowNavigation('/admin/cms/entries', null), true);
  assert.equal(allowNavigation('/admin/cms/entries', () => false), false);
  assert.equal(allowNavigation('/admin/cms/entries', () => true), true);
  const seen: string[] = [];
  allowNavigation('/admin/x', (href) => { seen.push(href); return true; });
  assert.deepEqual(seen, ['/admin/x']);
});

test('asking to leave does not clear the guard', () => {
  let asked = 0;
  setNavigationGuard(() => { asked += 1; return true; });
  assert.equal(canLeave('/admin/login'), true);
  assert.equal(canLeave('/admin/login'), true);
  assert.equal(asked, 2, 'охранник остаётся на месте и спрашивается снова');
  setNavigationGuard(() => false);
  assert.equal(canLeave('/admin/login'), false);
  setNavigationGuard(null);
  assert.equal(canLeave('/admin/login'), true);
});

test('history traversal restores the previous address only when refused', () => {
  assert.equal(historyRestore(true, '/admin/cms/entries/3'), null);
  assert.equal(historyRestore(false, '/admin/cms/entries/3'), '/admin/cms/entries/3');
});

const photo: MediaItem = {
  id: 1, url: '/media/a/orig.jpg', width: 1920, height: 1080, mime: 'image/jpeg', size: 245_760,
  originalName: 'hero.jpg', alt: { ru: 'Горы' }, uploadedBy: 2, createdAt: '2026-10-14T10:00:00.000Z',
  variants: [
    { format: 'avif', width: 480, url: '/media/a/480.avif' },
    { format: 'webp', width: 960, url: '/media/a/960.webp' },
    { format: 'webp', width: 480, url: '/media/a/480.webp' },
  ],
};

test('formats file sizes in Russian', () => {
  assert.equal(formatSize(0), '0 Б');
  assert.equal(formatSize(512), '512 Б');
  assert.equal(formatSize(1536), '1,5 КБ');
  assert.equal(formatSize(245_760), '240 КБ');
  assert.equal(formatSize(1_258_291), '1,2 МБ');
});

test('builds media captions, thumbnails and default alt', () => {
  assert.equal(mediaCaption(photo), '1920 × 1080 · 240 КБ');
  assert.equal(thumbnailUrl(photo), '/media/a/480.webp');
  assert.equal(thumbnailUrl({ ...photo, variants: [] }), '/media/a/orig.jpg');
  assert.equal(defaultAlt(photo, 'ru'), 'Горы');
  assert.equal(defaultAlt(photo, 'en'), '');
});

test('describes upload rows', () => {
  assert.equal(uploadLabel({ state: 'queued', percent: 0 }), 'В очереди');
  assert.equal(uploadLabel({ state: 'uploading', percent: 37.4 }), '37 %');
  assert.equal(uploadLabel({ state: 'uploading', percent: 140 }), '100 %');
  assert.equal(uploadLabel({ state: 'processing', percent: 100 }), 'Обработка…');
  assert.equal(uploadLabel({ state: 'done', percent: 100 }), 'Готово');
  assert.equal(uploadLabel({ state: 'error', percent: 0, message: 'Файл больше 20 МБ.' }), 'Файл больше 20 МБ.');
  assert.equal(uploadLabel({ state: 'error', percent: 0 }), 'Не удалось загрузить файл.');
});

function fakeXhr(reply: { status: number; body: string } | 'network', progress: number[] = []) {
  const headers: Record<string, string> = {};
  const xhr = {
    headers,
    status: 0,
    responseText: '',
    withCredentials: false,
    upload: { onprogress: null as null | ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) },
    onload: null as null | (() => void),
    onerror: null as null | (() => void),
    open() {},
    onabort: null as null | (() => void),
    abort() { xhr.onabort?.(); },
    setRequestHeader(name: string, value: string) { headers[name] = value; },
    getResponseHeader: () => null,
    send() {
      for (const loaded of progress) xhr.upload.onprogress?.({ lengthComputable: true, loaded, total: 200 });
      if (reply === 'network') { xhr.onerror?.(); return; }
      xhr.status = reply.status;
      xhr.responseText = reply.body;
      xhr.onload?.();
    },
  };
  return xhr;
}

test('uploads a form with progress, CSRF and error envelope', async () => {
  const unauthenticated: number[] = [];
  const make = (xhr: ReturnType<typeof fakeXhr>) => createApiClient({
    createXhr: () => xhr,
    fetch: async () => { throw new Error('no fetch'); },
    getCsrfToken: () => 'tok',
    onUnauthenticated: () => unauthenticated.push(1),
  });
  const seen: number[] = [];
  const ok = fakeXhr({ status: 201, body: '{"created":[{"id":1}],"failed":[]}' }, [50, 150]);
  const result = await make(ok).upload<{ created: unknown[] }>('/api/media', new FormData(), (value) => seen.push(value));
  assert.equal(result.created.length, 1);
  assert.deepEqual(seen, [25, 75, 100]);
  assert.equal(ok.headers['X-CSRF-Token'], 'tok');
  assert.equal('Content-Type' in ok.headers, false);

  const bad = fakeXhr({
    status: 400,
    body: '{"error":{"code":"validation_failed","message":"Файлы не загружены."},"created":[],"failed":[{"name":"a.svg","message":"Нельзя"}]}',
  });
  await assert.rejects(make(bad).upload('/api/media', new FormData()), (error: ApiFailure) => {
    assert.equal(error.status, 400);
    assert.deepEqual(error.failed, [{ name: 'a.svg', message: 'Нельзя' }]);
    return true;
  });
  await assert.rejects(make(fakeXhr('network')).upload('/api/media', new FormData()), (error: ApiFailure) => error.code === 'network');
  await assert.rejects(make(fakeXhr({ status: 401, body: '{}' })).upload('/api/media', new FormData()));
  assert.deepEqual(unauthenticated, [1]);
});

test('aborting an upload rejects with an aborted failure and ignores late answers', async () => {
  const xhr = fakeXhr({ status: 201, body: '{}' });
  xhr.send = () => {}; // ответа нет: загрузка висит до отмены
  const client = createApiClient({
    createXhr: () => xhr,
    fetch: async () => { throw new Error('no fetch'); },
    getCsrfToken: () => null,
    onUnauthenticated: () => {},
  });
  const controller = new AbortController();
  const pending = client.upload('/api/media', new FormData(), undefined, controller.signal);
  controller.abort();
  await assert.rejects(pending, (error: ApiFailure) => error.code === 'aborted');
  await assert.rejects(
    client.upload('/api/media', new FormData(), undefined, controller.signal),
    (error: ApiFailure) => error.code === 'aborted',
  );
});
