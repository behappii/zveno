import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { buildSiteTheme } from '../scripts/lib/build-site-assets.ts';
import { formConsent, formOrigin, formsHttp, htmlToken } from './helpers/cms-forms-http.ts';

const contact = 'cms/contact';

async function buildContactTheme(t: TestContext, name: string, override?: string) {
  const outDir = await mkdtemp(join(tmpdir(), 'zveno-contact-theme-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const cms = createCmsModule();
  if (override) {
    const source = join(outDir, 'Contact.svelte');
    await writeFile(source, override);
    cms.optionalTemplates = { ...cms.optionalTemplates, contact: source };
  }
  const { manifest, output } = await buildSiteTheme({
    directory: `packages/theme-${name}`, modules: [cms], outDir,
  });
  const { templateSources } = await import(pathToFileURL(join(output, 'server/index.js')).href);
  const theme = await loadTheme(name, manifest.version, join(outDir, 'themes'));
  assert.equal(theme.supports?.(contact), true);
  return { theme, source: templateSources[contact] };
}

for (const name of ['default', 'plain']) {
  test(`${name} renders the CMS contact template with localized content and styles`, async (t) => {
    const { theme, source } = await buildContactTheme(t, name);
    const { app, rows } = await formsHttp({ theme });
    t.after(() => app.close());

    const themeStyles = name === 'default' ? ['theme.css'] : ['tokens.css', 'plain.css'];
    const styles = [
      ...themeStyles.map((file) => `${theme.assetBase}/${file}`),
      ...['tokens.css', 'zveno.css', 'fonts.css', 'contact.css'].map((file) => `/cms-assets/${file}`),
    ];
    const english = {
      title: 'Contact us', hint: 'Between 1 and 5000 characters.', submit: 'Send message',
      privacy: 'Privacy policy', sent: 'If a message was submitted, it has been accepted for processing.',
    };
    for (const [locale, strings] of Object.entries({
      ru: {
        title: 'Связаться с нами', hint: 'От 1 до 5000 символов.', submit: 'Отправить сообщение',
        privacy: 'Политика конфиденциальности', sent: 'Если сообщение было отправлено, оно принято к обработке.',
      },
      en: english,
      fr: english,
    })) {
      const prefix = locale === 'ru' ? '' : `/${locale}`;
      const response = await app.inject(`${prefix}/contact?sent=1`);
      assert.equal(response.statusCode, 200, response.body);
      assert.ok(response.body.includes(`<html lang="${locale}">`));
      assert.deepEqual(response.body.match(/<title>[^<]*<\/title>/g), [`<title>${strings.title} · Fixture</title>`]);
      assert.ok(response.body.includes(`<h1 class="t-h2">${strings.title}</h1>`));
      assert.ok(response.body.includes(`<p role="status">${strings.sent}</p>`));
      assert.ok(response.body.includes(`<form method="post" action="${prefix}/forms/contact" class="cms-contact-form">`));
      assert.ok(response.body.includes(`>${strings.hint}</p>`));
      assert.ok(response.body.includes(`>${strings.submit}</button>`));
      assert.ok(response.body.includes(`>${strings.privacy}</a>`));
      assert.ok(response.body.includes(formConsent[locale].text));
      assert.ok(htmlToken(response.body));
      assert.deepEqual(Array.from(response.body.matchAll(/<link rel="stylesheet" href="([^"]+)"/g), (match) => match[1]), styles);
      assert.doesNotMatch(response.body, /<script\b/i);
    }

    const token = htmlToken((await app.inject('/en/contact')).body);
    const headers = { origin: formOrigin, 'content-type': 'application/x-www-form-urlencoded' };
    const data = { token, name: 'Visitor', email: 'invalid', message: '</textarea><script>unexpected()</script>' };
    const invalid = await app.inject({ method: 'POST', url: '/en/forms/contact', headers, payload: new URLSearchParams(data).toString() });
    assert.equal(invalid.statusCode, 422, invalid.body);
    assert.equal(htmlToken(invalid.body), token);
    assert.match(invalid.body, /href="#contact-email"/);
    assert.match(invalid.body, /aria-describedby="contact-email-hint contact-email-error" aria-invalid="true"/);
    assert.match(invalid.body, /&lt;\/textarea>&lt;script>unexpected\(\)&lt;\/script>/);
    assert.doesNotMatch(invalid.body, /<script\b/i);

    const valid = await app.inject({ method: 'POST', url: '/en/forms/contact', headers,
      payload: new URLSearchParams({ ...data, email: 'visitor@example.test' }).toString() });
    assert.equal(valid.statusCode, 303, valid.body);
    assert.equal(valid.headers.location, '/en/contact?sent=1');
    assert.equal(rows[0]?.message, data.message);
    assert.equal(source, 'module');
  });

  test(`${name} uses the current module's contact declaration`, async (t) => {
    const { theme, source } = await buildContactTheme(t, name, '<p>Contact supplied by this site</p>');
    const { app } = await formsHttp({ theme });
    t.after(() => app.close());

    const response = await app.inject('/contact');
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.body, /<p>Contact supplied by this site<\/p>/);
    assert.equal(source, 'module');
  });
}
