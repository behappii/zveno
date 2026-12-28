import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ModuleContext, PublicModuleContext } from '../../../../packages/module-kit/src/index.ts';
import { requestLogFields } from '../../../../packages/module-kit/src/logging.ts';
import { escapeHtml, type TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import { baseContactPolicy, contactContentSecurityPolicy } from './render.ts';
import { renderCms, sendCmsHtml } from '../public/render.ts';
import { createFormService } from './service.ts';
import { contactTokenLifetimeMs, FormValidationError, type ContactConsent, type FormErrors, type FormValues } from './types.ts';

class ContactHttpError extends Error {
  readonly status: number;
  constructor(status: number) { super('Contact request rejected'); this.status = status; }
}
export function validateContactConfig(context: ModuleContext, consent: ContactConsent): void {
  if (!context.security) throw new Error('Contact form requires REQUEST_TOKEN_SECRET');
  for (const locale of context.site.locales) {
    const entry = consent[locale];
    if (!entry || typeof entry.text !== 'string' || !entry.text.trim() || typeof entry.privacyUrl !== 'string'
      || !/^\/(?!\/)/.test(entry.privacyUrl) || /[\\\x00-\x20\x7f]/.test(entry.privacyUrl)
      || /%[0-9a-f]{2}/i.test(entry.privacyUrl) && !safeEncodedPrivacy(entry.privacyUrl)) throw new Error('Contact form requires valid consent for every configured locale');
  }
}
function safeEncodedPrivacy(url: string): boolean {
  try { const decoded = decodeURIComponent(url); return /^\/(?!\/)/.test(decoded) && !/[\\\x00-\x20\x7f]/.test(decoded); } catch { return false; }
}
function parseForm(buffer: Buffer): Record<string, string> {
  try {
    const body = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    const result: Record<string, string> = Object.create(null);
    if (!body) return result;
    for (const pair of body.split('&')) {
      const index = pair.indexOf('=');
      const key = decodeURIComponent((index < 0 ? pair : pair.slice(0, index)).replace(/\+/g, ' '));
      const value = decodeURIComponent((index < 0 ? '' : pair.slice(index + 1)).replace(/\+/g, ' '));
      if (!['name', 'email', 'message', 'token'].includes(key) || Object.hasOwn(result, key)) throw new ContactHttpError(400);
      result[key] = value;
    }
    return result;
  } catch { throw new ContactHttpError(400); }
}
const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow');
function sendError(reply: FastifyReply, status: number, locale: string) {
  noStore(reply);
  const ru = locale === 'ru';
  const message = status === 503 ? (ru ? 'Не удалось отправить сообщение. Повторите позже.' : 'Unable to submit the message. Please try again later.')
    : status === 429 ? (ru ? 'Слишком много попыток. Повторите позже.' : 'Too many attempts. Please try again later.')
      : (ru ? 'Не удалось обработать запрос. Откройте форму и повторите.' : 'Unable to process the request. Open the form and try again.');
  return reply.code(status).type('text/html; charset=utf-8').send(`<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${status}</title></head><body><main><h1>${status}</h1><p>${message}</p></main></body></html>`);
}
export async function registerContactRoutes(app: FastifyInstance, context: PublicModuleContext, deps: {
  service: ReturnType<typeof createFormService>; consent: ContactConsent; now?: () => Date;
  siteData(locale: string): Promise<{ values: Record<string, unknown>; menus: NonNullable<TemplateProps['menus']> }>;
}): Promise<void> {
  validateContactConfig(context, deps.consent);
  const security = context.security!;
  const now = deps.now ?? (() => new Date());
  await app.register(async (scope) => {
    scope.addHook('onSend', async (_request, reply, payload) => { noStore(reply); return payload; });
    scope.setErrorHandler((error, request, reply) => {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      const status = error instanceof ContactHttpError ? error.status
        : code === 'FST_ERR_CTP_BODY_TOO_LARGE' ? 413
          : code === 'FST_ERR_CTP_INVALID_CONTENT_LENGTH' ? 400 : 503;
      if (status === 503) request.log.error(requestLogFields(request, 'contact_request_failed', { status }));
      const locale = (request.routeOptions.config as { contactLocale?: string }).contactLocale ?? context.site.defaultLocale;
      return sendError(reply, status, locale);
    });
    scope.addHook('onRequest', async (request, reply) => {
      noStore(reply);
      reply.header('Content-Security-Policy', baseContactPolicy);
      if (request.method !== 'POST') return;
      const gate = await security.consumeRateLimit({ scope: 'cms.contact.v1', key: security.clientKey(request.ip), limit: 5, windowMs: 900000 });
      if (!gate.allowed) {
        reply.header('Retry-After', String(gate.retryAfterSeconds));
        throw new ContactHttpError(429);
      }
      if (request.headers.origin !== context.publicOrigin) throw new ContactHttpError(403);
      if (!/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(request.headers['content-type'] ?? '')) throw new ContactHttpError(415);
    });
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'buffer' }, (_request, body, done) => {
      try { done(null, parseForm(typeof body === 'string' ? Buffer.from(body) : body)); } catch { done(new ContactHttpError(400)); }
    });
    for (const locale of context.site.locales) {
      const prefix = locale === context.site.defaultLocale ? '' : `/${locale}`;
      const config = { contactLocale: locale };
      const send = async (request: FastifyRequest, reply: FastifyReply, token: string,
        values: FormValues | undefined, errors: FormErrors | undefined, sent: boolean, status = 200) => {
        const theme = await context.public.forRequest(request);
        const { values: settings, menus } = await deps.siteData(locale);
        const rendered = await renderCms('cms/contact', {
          entry: null, site: context.site, settings, menus, locale, assetBase: theme.assetBase,
          form: { action: `${prefix}/forms/contact`, token, values, errors, sent, consent: deps.consent[locale] },
          translations: context.site.locales.map((language) => ({
            locale: language, label: language.toUpperCase(),
            href: `${language === context.site.defaultLocale ? '' : `/${language}`}/contact`,
          })),
        }, theme);
        reply.header('Content-Security-Policy', contactContentSecurityPolicy(rendered, context.publicOrigin));
        return sendCmsHtml(reply, locale, rendered, status);
      };
      scope.get(`${prefix}/contact`, { config }, async (request, reply) => {
        const token = security.signToken({ purpose: 'cms.contact.submit', payload: { formKey: 'contact', locale, nonce: randomBytes(32).toString('base64url') }, expiresAt: new Date(now().getTime() + contactTokenLifetimeMs) });
        return send(request, reply, token, undefined, undefined, new URL(request.url, context.publicOrigin).searchParams.get('sent') === '1');
      });
      scope.post(`${prefix}/forms/contact`, { config, bodyLimit: 16384 }, async (request, reply) => {
        const body = request.body as Record<string, string>;
        const token = body.token ?? '';
        const payload = security.verifyToken(token, 'cms.contact.submit');
        if (!payload || Object.keys(payload).length !== 3 || payload.formKey !== 'contact' || payload.locale !== locale
          || typeof payload.nonce !== 'string' || payload.nonce.length !== 43 || !/^[A-Za-z0-9_-]{43}$/.test(payload.nonce)
          || Buffer.from(payload.nonce, 'base64url').toString('base64url') !== payload.nonce) throw new ContactHttpError(403);
        const values = { name: body.name ?? '', email: body.email ?? '', message: body.message ?? '' };
        try {
          await deps.service.submit({ ...values, formKey: 'contact', locale, nonceHash: createHash('sha256').update(payload.nonce).digest('hex') });
        } catch (error) {
          if (error instanceof FormValidationError) return send(request, reply, token, values, error.fields, false, 422);
          throw error;
        }
        return reply.redirect(`${prefix}/contact?sent=1`, 303);
      });
    }
  });
}
