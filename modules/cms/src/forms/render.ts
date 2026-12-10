import { createHash } from 'node:crypto';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { escapeHtml, safeUrl, type RenderResult } from '../../../../packages/theme-kit/src/index.ts';
import type { ContactConsent, FormErrors, FormValues } from './types.ts';
export function renderContactForm(input: {
  locale: string; defaultLocale: string; token: string; values: FormValues; errors: FormErrors;
  sent: boolean; consent: ContactConsent[string];
}): RenderResult {
  const ru = input.locale === 'ru';
  const labels = ru ? { name: 'Имя', email: 'Email', message: 'Сообщение' } : { name: 'Name', email: 'Email', message: 'Message' };
  const title = ru ? 'Связаться с нами' : 'Contact us';
  const action = `${input.locale === input.defaultLocale ? '' : `/${input.locale}`}/forms/contact`;
  const errors = Object.entries(input.errors);
  const summary = errors.length ? `<section class="cms-contact-summary" aria-labelledby="contact-errors" tabindex="-1"><h2 id="contact-errors" class="t-title-card-lg">${ru ? 'Проверьте поля формы' : 'Check the form fields'}</h2><ul>${errors.map(([field, error]) => `<li><a class="zv-link" href="#contact-${field}">${escapeHtml(labels[field as keyof FormValues])}: ${escapeHtml(error!)}</a></li>`).join('')}</ul></section>` : '';
  const fields = (['name', 'email', 'message'] as const).map((field) => {
    const error = input.errors[field];
    const max = field === 'name' ? 100 : field === 'email' ? 320 : 5000;
    const attributes = `class="zv-input" id="contact-${field}" name="${field}" required aria-describedby="contact-${field}-hint${error ? ` contact-${field}-error` : ''}"${error ? ' aria-invalid="true"' : ''}`;
    const control = field === 'message' ? `<textarea ${attributes} rows="8">${escapeHtml(input.values[field])}</textarea>`
      : `<input ${attributes} type="${field === 'email' ? 'email' : 'text'}" autocomplete="${field}" value="${escapeHtml(input.values[field])}">`;
    return `<div class="cms-contact-field"><label class="zv-field" for="contact-${field}">${labels[field]}${control}</label><p class="cms-contact-hint" id="contact-${field}-hint">${ru ? `От 1 до ${max} символов.` : `Between 1 and ${max} characters.`}</p>${error ? `<p class="cms-contact-error" id="contact-${field}-error">${escapeHtml(error)}</p>` : ''}</div>`;
  }).join('');
  return {
    head: '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow">'
      + `<title>${title}</title><link rel="stylesheet" href="/cms-assets/tokens.css"><link rel="stylesheet" href="/cms-assets/zveno.css"><link rel="stylesheet" href="/cms-assets/fonts.css"><link rel="stylesheet" href="/cms-assets/contact.css">`,
    body: `<main id="content" class="zv-site cms-contact"><h1 class="t-h2">${title}</h1>${input.sent ? `<p role="status">${ru ? 'Если сообщение было отправлено, оно принято к обработке.' : 'If a message was submitted, it has been accepted for processing.'}</p>` : ''}${summary}<form method="post" action="${escapeHtml(action)}" class="cms-contact-form"><input type="hidden" name="token" value="${escapeHtml(input.token)}">${fields}<p class="cms-contact-consent">${escapeHtml(input.consent.text)} <a class="zv-link" href="${escapeHtml(safeUrl(input.consent.privacyUrl))}">${ru ? 'Политика конфиденциальности' : 'Privacy policy'}</a></p><button type="submit" class="zv-btn zv-btn--primary">${ru ? 'Отправить сообщение' : 'Send message'}</button></form></main>`,
  };
}

const policyTail = "font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
export const baseContactPolicy = `default-src 'none'; style-src 'self'; img-src 'self'; ${policyTail}`;

function styleHash(css: string): string {
  return `'sha256-${createHash('sha256').update(css).digest('base64')}'`;
}

export function contactContentSecurityPolicy(rendered: RenderResult, publicOrigin: string): string {
  const elements = new Set<string>();
  const attributes = new Set<string>();
  const origins = new Set<string>();
  const document = parse(`<!doctype html><html><head>${rendered.head}</head><body>${rendered.body}</body></html>`);

  function visit(node: DefaultTreeAdapterTypes.Node) {
    if ('tagName' in node) {
      if (node.tagName === 'style') {
        const css = node.childNodes.filter((child) => child.nodeName === '#text' && 'value' in child)
          .map((child) => child.value).join('');
        elements.add(styleHash(css));
      }
      for (const attribute of node.attrs) {
        if (attribute.name === 'style') attributes.add(styleHash(attribute.value));
        if (node.tagName === 'img' && attribute.name === 'src') {
          try {
            const url = new URL(attribute.value, publicOrigin);
            if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
              && url.origin !== publicOrigin && !/[\s'";*]/.test(url.origin)) origins.add(url.origin);
          } catch { /* A malformed src contributes no CSP source. */ }
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  }
  visit(document);
  const elementSources = ["'self'", ...elements].join(' ');
  const attributeSources = attributes.size ? ["'unsafe-hashes'", ...attributes].join(' ') : "'none'";
  const imageSources = ["'self'", ...origins].join(' ');
  return `default-src 'none'; style-src 'self'; style-src-elem ${elementSources}; style-src-attr ${attributeSources}; img-src ${imageSources}; ${policyTail}`;
}
