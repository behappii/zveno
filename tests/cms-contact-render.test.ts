import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { formConsent, formOrigin, formsHttp, htmlToken } from './helpers/cms-forms-http.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';

test('contact theme receives localized props and exact CSS hashes', async (t) => {
  const seen: { template: string; props: TemplateProps }[] = [];
  const sheet = '.contact { color: red }';
  const style = 'color: blue';
  const fixture = await formsHttp({ theme: {
    assetBase: '/theme',
    supports: (name) => name === 'cms/contact',
    render(template, props) {
      seen.push({ template, props: props as TemplateProps });
      return { head: `<style>${sheet}</style>`, body: `<main style="${style}"><img src="http://127.0.0.1:9123/logo.png" alt=""></main>` };
    },
  } });
  t.after(() => fixture.app.close());

  const get = await fixture.app.inject('/en/contact?sent=1');
  assert.equal(get.statusCode, 200, get.body);
  assert.equal(seen[0].template, 'cms/contact');
  const { props } = seen[0];
  assert.equal(props.locale, 'en');
  assert.equal(props.assetBase, '/theme');
  assert.equal(props.form?.action, '/en/forms/contact');
  assert.equal(props.form?.sent, true);
  assert.deepEqual(props.form?.consent, formConsent.en);
  const token = props.form?.token;
  assert.ok(token);
  const policy = String(get.headers['content-security-policy']);
  const hash = (content: string) => "'sha256-" + createHash('sha256').update(content).digest('base64') + "'";
  assert.ok(policy.includes("style-src-elem 'self' " + hash(sheet)));
  assert.ok(policy.includes("style-src-attr 'unsafe-hashes' " + hash(style)));
  assert.ok(policy.includes("img-src 'self' http://127.0.0.1:9123"));
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);

  const headers = { origin: formOrigin, 'content-type': 'application/x-www-form-urlencoded' };
  const data = { token, name: 'Visitor', email: 'invalid', message: 'Localized message' };
  const invalid = await fixture.app.inject({ method: 'POST', url: '/en/forms/contact', headers, payload: new URLSearchParams(data).toString() });
  assert.equal(invalid.statusCode, 422, invalid.body);
  assert.equal(seen[1].props.form?.token, token);
  assert.equal(seen[1].props.form?.values?.message, data.message);
  assert.ok(seen[1].props.form?.errors?.email);

  const valid = await fixture.app.inject({ method: 'POST', url: '/en/forms/contact', headers,
    payload: new URLSearchParams({ ...data, email: 'visitor@example.test' }).toString() });
  assert.equal(valid.statusCode, 303);
  assert.equal(valid.headers.location, '/en/contact?sent=1');
  assert.equal(seen.length, 2);
});

test('legacy contact fallback preserves local token and escaping', async (t) => {
  const fixture = await formsHttp();
  t.after(() => fixture.app.close());
  const get = await fixture.app.inject('/en/contact');
  const token = htmlToken(get.body);
  const payload = new URLSearchParams({ token, name: 'Visitor', email: 'invalid', message: '</textarea><script>unexpected()</script>' });
  const response = await fixture.app.inject({ method: 'POST', url: '/en/forms/contact',
    headers: { origin: formOrigin, 'content-type': 'application/x-www-form-urlencoded' }, payload: payload.toString() });
  assert.equal(response.statusCode, 422, response.body);
  assert.equal(htmlToken(response.body), token);
  assert.doesNotMatch(response.body, /<script>/);
  assert.match(response.body, /&lt;script&gt;/);
});

test('contact rendering and site data failures return redacted 503 responses', async (t) => {
  for (const options of [{ siteDataFault: true }, { theme: {
    assetBase: '/broken-theme',
    supports: () => true,
    render() { throw new Error('PRIVATE_RENDER_DATA'); },
  } }]) {
    const fixture = await formsHttp(options);
    t.after(() => fixture.app.close());
    const response = await fixture.app.inject('/en/contact');
    assert.equal(response.statusCode, 503);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.doesNotMatch(response.body, /PRIVATE_|name="token"/);
  }
});
