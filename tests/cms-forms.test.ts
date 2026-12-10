import assert from 'node:assert/strict';
import test from 'node:test';
import { Writable } from 'node:stream';
import { parse } from 'parse5';
import { createFormService } from '../modules/cms/src/forms/service.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { createApp } from '../packages/kernel/src/index.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { csrfTokenFor } from '../packages/kernel/src/auth/sessions.ts';
import { MemoryAuthStore } from '../packages/kernel/src/auth/store.ts';
import { siteConfig } from '../site.config.ts';
import { formsHttp, formConsent, formOrigin, formSecret, htmlToken } from './helpers/cms-forms-http.ts';

const valid = { name: 'Имя', email: 'MixedCase@example.test', message: 'Обращение' };
const encoded = (token: string, patch: Record<string, string> = {}) => new URLSearchParams({ ...valid, token, ...patch }).toString();
const headers = { origin: formOrigin, 'content-type': 'application/x-www-form-urlencoded' };

test('contact service normalizes structured input and rejects invalid fields before storage', async () => {
  const rows: unknown[] = [];
  const service = createFormService({ locales: ['ru', 'en'], store: { insertOnce: async (input) => { rows.push(input); return { id: rows.length }; } } });
  const input = { ...valid, formKey: 'contact' as const, locale: 'ru', nonceHash: 'a'.repeat(64) };
  await service.submit({ ...input, name: '  Имя  ', message: '  Первая\r\nВторая\rТретья  ' });
  assert.deepEqual(rows[0], { ...input, message: 'Первая\nВторая\nТретья' });
  await service.submit({ ...input, name: '😀'.repeat(100), message: '😀'.repeat(5000) });
  const email320 = 'a'.repeat(64) + '@' + Array(4).fill('b'.repeat(63)).join('.');
  assert.equal(email320.length, 320);
  await service.submit({ ...input, name: 'A', email: email320, message: 'B' });
  for (const patch of [{ name: '' }, { name: 'x'.repeat(101) }, { email: 'x'.repeat(321) }, { email: 'invalid' },
    { message: 'x'.repeat(5001) }, { message: ' ' }, { name: '\0' }, { message: '\ud800' }, { locale: 'de' }, { nonceHash: 'not-a-hash' }]) {
    await assert.rejects(service.submit({ ...input, ...patch }));
  }
  assert.equal(rows.length, 3);
});

test('secret is explicit and enabled contact configuration fails closed while default site stays disabled', async () => {
  assert.equal(readRuntimeEnv({}).requestTokenSecret, undefined);
  assert.equal(readRuntimeEnv({ REQUEST_TOKEN_SECRET: formSecret }).requestTokenSecret, formSecret);
  for (const secret of ['PRIVATE_BAD_SECRET', 'aa', 'z'.repeat(64)]) {
    assert.throws(() => readRuntimeEnv({ REQUEST_TOKEN_SECRET: secret }), (e: Error) => !e.message.includes(secret));
  }
  const opts = { logger: false as const, adminDir: null, authStore: new MemoryAuthStore() };
  await assert.rejects(createApp({ ...siteConfig, modules: [createCmsModule({ contact: { enabled: true, consent: formConsent } })] }, opts));
  const invalidConsents: Readonly<Record<string, { text: string; privacyUrl: string }>>[] = [
    {}, { en: formConsent.en }, { ru: { text: '', privacyUrl: '/privacy' } },
    { ru: { text: 'Consent', privacyUrl: '//evil.test' } }, { ru: { text: 'Consent', privacyUrl: '/\\evil.test' } },
  ];
  for (const consent of invalidConsents) {
    await assert.rejects(createApp({ ...siteConfig, modules: [createCmsModule({ contact: { enabled: true, consent } })] }, {
      ...opts, env: { publicOrigin: formOrigin, trustProxy: false, production: false, requestTokenSecret: formSecret },
    }));
  }
  const { app } = await createApp(siteConfig, opts);
  try {
    assert.equal((await app.inject('/contact')).statusCode, 404);
    assert.equal((await app.inject({ method: 'POST', url: '/forms/contact', payload: 'x' })).statusCode, 404);
  } finally { await app.close(); }
});

test('public HTML PRG stores once supports configured locales and confirmation has no PII', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  for (const [prefix, ip] of [['', '192.0.2.1'], ['/en', '192.0.2.2'], ['/fr', '192.0.2.3']]) {
    const get = await f.app.inject(`${prefix}/contact`);
    assert.equal(get.statusCode, 200); assert.equal(get.headers['cache-control'], 'no-store');
    const token = htmlToken(get.body);
    const again = await f.app.inject(`${prefix}/contact`); assert.notEqual(htmlToken(again.body), token);
    const post = () => f.app.inject({ method: 'POST', url: `${prefix}/forms/contact`, remoteAddress: ip, headers, payload: encoded(token) });
    for (const response of [await post(), await post()]) {
      assert.equal(response.statusCode, 303, response.body);
      assert.equal(response.headers.location, `${prefix}/contact?sent=1`);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    const before = f.rows.length;
    const confirmation = await f.app.inject(`${prefix}/contact?sent=1`);
    assert.equal(confirmation.statusCode, 200); assert.equal(f.rows.length, before);
    assert.doesNotMatch(confirmation.body, /MixedCase@example|Обращение|name="id"/);
  }
  assert.equal(f.rows.length, 3);
  for (const path of ['/de/contact', '/ru/contact', '/api/forms/contact', '/forms/contact/1']) assert.equal((await f.app.inject(path)).statusCode, 404);
});

test('bad origins token purpose locale signature and expiry insert nothing even with admin cookies', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  const token = htmlToken((await f.app.inject('/contact')).body);
  let i = 1;
  for (const origin of [undefined, 'null', 'https://evil.test', formOrigin + '/']) {
    const requestHeaders: Record<string, string> = { 'content-type': headers['content-type'], host: 'evil.test', cookie: 'zveno_session=fixture-session' };
    if (origin !== undefined) requestHeaders.origin = origin;
    const response = await f.app.inject({ method: 'POST', url: '/forms/contact', remoteAddress: `192.0.2.${i++}`,
      headers: requestHeaders, payload: encoded(token) });
    assert.equal(response.statusCode, 403, response.body); assert.equal(response.headers['cache-control'], 'no-store');
  }
  const badPurpose = f.signer.signToken({ purpose: 'other', payload: { formKey: 'contact', locale: 'ru', nonce: 'A'.repeat(43) }, expiresAt: new Date('2026-11-08T00:30:00Z') });
  for (const [url, bad] of [['/forms/contact', ''], ['/forms/contact', token + 'x'], ['/forms/contact', badPurpose], ['/en/forms/contact', token]]) {
    const r = await f.app.inject({ method: 'POST', url, remoteAddress: `192.0.2.${i++}`, headers, payload: encoded(bad) }); assert.equal(r.statusCode, 403, r.body);
  }
  f.setTime(new Date('2026-11-08T00:30:00Z'));
  assert.equal((await f.app.inject({ method: 'POST', url: '/forms/contact', headers, payload: encoded(token) })).statusCode, 403);
  assert.equal(f.rows.length, 0);
});

test('logged in HTML submission needs its token but API still needs admin csrf', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  const token = htmlToken((await f.app.inject('/contact')).body);
  const cookie = 'zveno_session=fixture-session';
  const ok = await f.app.inject({ method: 'POST', url: '/forms/contact', headers: { ...headers, cookie }, payload: encoded(token) });
  assert.equal(ok.statusCode, 303, ok.body);
  assert.equal((await f.app.inject({ method: 'POST', url: '/forms/contact', headers: { ...headers, cookie }, payload: encoded('') })).statusCode, 403);
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/probe/protected', headers: { origin: formOrigin, cookie } })).statusCode, 403);
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/probe/protected', headers: { origin: formOrigin, cookie, 'x-csrf-token': csrfTokenFor('fixture-session') } })).statusCode, 200);
});

test('scoped parser rejects malformed input types duplicates and bytes above 16KiB', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  const token = htmlToken((await f.app.inject('/contact')).body);
  let ip = 1;
  const call = (payload: string, type = headers['content-type']) => f.app.inject({ method: 'POST', url: '/forms/contact', remoteAddress: `198.51.100.${ip++}`, headers: { ...headers, 'content-type': type }, payload });
  for (const payload of [encoded(token) + '&name=second', encoded(token) + '&token=x', encoded(token) + '&unknown=x', encoded(token) + '&__proto__=x', 'name=%GG', 'name=%C0%AF']) {
    const r = await call(payload); assert.equal(r.statusCode, 400, r.body); assert.equal(r.headers['cache-control'], 'no-store');
  }
  for (const type of ['application/json', 'text/plain', 'multipart/form-data; boundary=test']) assert.equal((await call('{}', type)).statusCode, 415);
  // An encoded ASCII message can reach the byte boundary while remaining <=5000 decoded code points.
  const base = new URLSearchParams({ name: valid.name, email: valid.email, token }).toString() + '&message=';
  const room = 16384 - Buffer.byteLength(base);
  const message = '%F0%9F%98%80'.repeat(Math.floor(room / 12)) + 'x'.repeat(room % 12);
  const exact = await call(base + message); assert.equal(exact.statusCode, 303, exact.body);
  assert.equal((await call(base + message + 'x')).statusCode, 413);
  assert.equal(f.rows.length, 1);
});

test('invalid fields render escaped values with accessible errors and zero writes', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  const token = htmlToken((await f.app.inject('/contact')).body);
  const payload = encoded(token, { email: 'bad', message: '</textarea><script>PRIVATE_XSS()</script>' });
  const r = await f.app.inject({ method: 'POST', url: '/forms/contact', headers, payload });
  assert.equal(r.statusCode, 422); assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(f.rows.length, 0);
  assert.match(r.body, /aria-invalid="true"/); assert.match(r.body, /aria-describedby=/);
  assert.match(r.body, /&lt;script&gt;PRIVATE_XSS/); assert.equal(htmlToken(r.body), token);
  const document = parse(r.body);
  const visit = (node: { nodeName: string; childNodes?: unknown[] }): void => {
    assert.notEqual(node.nodeName, 'script');
    for (const child of node.childNodes ?? []) visit(child as Parameters<typeof visit>[0]);
  };
  visit(document);
});

test('all failed attempts count before validation across locales and spoofed forwarding headers', async (t) => {
  const f = await formsHttp(); t.after(() => f.app.close());
  const payload = encoded(htmlToken((await f.app.inject('/contact')).body));
  const tries = [
    { headers: { ...headers, origin: 'null' }, payload },
    { headers: { ...headers, 'content-type': 'application/json' }, payload: '{}' },
    { headers, payload: 'x'.repeat(16385) },
    { headers, payload: encoded('bad') },
    { headers, payload: payload + '&name=duplicate' },
  ];
  for (const item of tries) assert.ok((await f.app.inject({ method: 'POST', url: '/forms/contact', remoteAddress: '203.0.113.1', ...item })).statusCode >= 400);
  const limited = await f.app.inject({ method: 'POST', url: '/en/forms/contact', remoteAddress: '203.0.113.1', headers: { ...headers, 'x-forwarded-for': '10.1.2.3' }, payload });
  assert.equal(limited.statusCode, 429); assert.equal(limited.headers['retry-after'], '900'); assert.equal(f.rows.length, 0);
});

test('success and parser database limiter failures keep private sentinels out of logs and response', async (t) => {
  const logs: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, callback) { logs.push(String(chunk)); callback(); } });
  const f = await formsHttp({ logger: { stream } }); t.after(() => f.app.close());
  const token = htmlToken((await f.app.inject('/contact')).body);
  const privateValues = { name: 'PRIVATE_NAME_782', email: 'PRIVATE_EMAIL_782@example.test', message: 'PRIVATE_MESSAGE_782' };
  const post = () => f.app.inject({ method: 'POST', url: '/forms/contact', headers, payload: encoded(token, privateValues) });
  assert.equal((await post()).statusCode, 303);
  f.control.fault = true;
  const failure = await post(); assert.equal(failure.statusCode, 503);
  f.control.fault = false; f.control.rateFault = true;
  assert.equal((await post()).statusCode, 503);
  f.control.rateFault = false;
  const malformed = await f.app.inject({ method: 'POST', url: '/forms/contact', headers, remoteAddress: '192.0.2.70', payload: encoded(token, privateValues) + '&name=%GG' });
  assert.equal(malformed.statusCode, 400);
  const serialized = logs.join('') + failure.body;
  for (const sentinel of [...Object.values(privateValues), token, formSecret, 'SQL secret', 'PRIVATE_RATE_FAULT']) assert.ok(!serialized.includes(sentinel), sentinel);
  assert.equal(f.rows.length, 1);
});
