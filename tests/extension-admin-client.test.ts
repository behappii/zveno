import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiFailure, createApiClient, type XhrLike } from '../packages/admin/src/lib/api.ts';

const first = '27ff3a59-3516-4442-9fa9-6552f325873f';
const second = 'c180ef64-607d-4486-a4b3-e6489595a53a';
const header = 'X-Zveno-Generation';
const conflict = { error: { code: 'stale_generation', message: 'Состав сайта изменился.' } };

test('the tab keeps the original generation across reads and never replays conflicting writes', async () => {
  const calls: Headers[] = [];
  let stale = 0;
  let signedOut = 0;
  const api = createApiClient({
    getCsrfToken: () => 'csrf',
    onUnauthenticated: () => { signedOut++; },
    onStaleGeneration: () => { stale++; },
    fetch: (async (_url, init) => {
      calls.push(new Headers(init?.headers));
      const headers = { [header]: calls.length === 1 ? first : second };
      return init?.method === 'GET'
        ? Response.json({}, { headers })
        : Response.json(conflict, { status: 409, headers });
    }) as typeof fetch,
  });
  await api.get('/api/auth/session');
  await api.get('/api/cms/entries/1');
  await assert.rejects(api.put('/api/cms/entries/1', { title: 'Черновик' }), (error: ApiFailure) =>
    error instanceof ApiFailure && error.status === 409 && error.code === 'stale_generation');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(headers => headers.get(header)), [null, null, first]);
  assert.equal(calls[2].get('X-CSRF-Token'), 'csrf');
  assert.equal(api.generation, first);
  assert.equal(stale, 1);
  assert.equal(signedOut, 0);
});

test('a static session cannot adopt the next deployment’s generation from a late API response', async () => {
  const calls: Headers[] = [];
  const api = createApiClient({
    getCsrfToken: () => 'csrf',
    onUnauthenticated: () => {},
    fetch: (async (_url, init) => {
      calls.push(new Headers(init?.headers));
      return Response.json({}, { headers: calls.length > 1 ? { [header]: second } : {} });
    }) as typeof fetch,
  });
  await api.get('/api/auth/session');
  await api.get('/api/cms/types');
  await api.post('/api/cms/entries');
  assert.equal(api.generation, null);
  assert.deepEqual(calls.map(headers => headers.get(header)), [null, null, null]);
});

test('uploads use the same generation and conflict handler as the login API', async () => {
  const headers = new Headers();
  let stale = 0;
  let sent = 0;
  const xhr: XhrLike = {
    status: 409, responseText: JSON.stringify(conflict), withCredentials: false,
    onabort: null, onload: null, onerror: null, upload: { onprogress: null },
    getResponseHeader: name => name === header ? second : null,
    setRequestHeader: (name, value) => headers.set(name, value),
    open() {}, abort() {}, send() { sent++; this.onload?.(); },
  };
  const api = createApiClient({
    getCsrfToken: () => 'csrf',
    onUnauthenticated: () => assert.fail('Unexpected logout'),
    onStaleGeneration: () => { stale++; },
    createXhr: () => xhr,
    fetch: (async () => Response.json({}, { headers: { [header]: first } })) as typeof fetch,
  });
  await api.post('/api/auth/login');
  await assert.rejects(api.upload('/api/media', new FormData()), { code: 'stale_generation' });
  assert.equal(headers.get(header), first);
  assert.equal(headers.get('X-CSRF-Token'), 'csrf');
  assert.equal(sent, 1);
  assert.equal(stale, 1);
  assert.equal(api.generation, first);
});
