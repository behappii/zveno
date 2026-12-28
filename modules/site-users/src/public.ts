import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ApiError, type PublicModuleContext } from '../../../packages/module-kit/src/index.ts';
import { requestLogFields } from '../../../packages/module-kit/src/logging.ts';
import { escapeHtml, type RenderResult } from '../../../packages/theme-kit/src/index.ts';
import { EMAIL_MAX_LENGTH, SITE_AUTH_TEMPLATE } from './auth-contract.ts';
import { SITE_AUTH_BODY_LIMIT, loginBody, registerBody, siteCookieOptions } from './http.ts';
import {
  accountCopy,
  credentialFields,
  renderAccountFallback,
  type AccountAction,
  type AccountErrors,
  type AccountPage,
  type VisitorAuthTemplateProps,
} from './public-view.ts';
import { SITE_SESSION_COOKIE, SITE_SESSION_MAX_AGE, SiteUsersRateLimitError, assertSiteOrigin, type SiteUsersService } from './service.ts';

const formContentType = 'application/x-www-form-urlencoded';
const assets = new Map([
  ['tokens.css', new URL('../../../design/system/tokens.css', import.meta.url)],
  ['zveno.css', new URL('../../../design/system/zveno.css', import.meta.url)],
  ['fonts.css', new URL('../../../design/fonts.css', import.meta.url)],
  ['auth.css', new URL('../templates/auth.css', import.meta.url)],
]);
for (const name of ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'math', 'vietnamese', 'symbols']) {
  const file = `fonts/onest-${name}.woff2`;
  assets.set(file, new URL(`../../../design/${file}`, import.meta.url));
}

type AccountFormBody = Partial<Record<'email' | 'password' | 'csrfToken', string>>;
type AccountRoute = { locale: string; action: AccountAction };
export type SiteUsersPublicOptions = { boardsEnabled?: boolean };

declare module 'fastify' {
  interface FastifyContextConfig {
    siteUsersAccount?: AccountRoute;
  }
}

function parseForm(body: Buffer | string): AccountFormBody {
  const fields: AccountFormBody = Object.create(null);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(typeof body === 'string' ? Buffer.from(body) : body);
    for (const pair of text.split('&')) {
      if (!pair) continue;
      const separator = pair.indexOf('=');
      const decode = (value: string) => decodeURIComponent(value.replaceAll('+', ' '));
      const name = decode(separator === -1 ? pair : pair.slice(0, separator));
      if ((name !== 'email' && name !== 'password' && name !== 'csrfToken') || Object.hasOwn(fields, name)) {
        throw new Error('Invalid form field');
      }
      fields[name] = separator === -1 ? '' : decode(pair.slice(separator + 1));
    }
    return fields;
  } catch {
    throw new ApiError(400, 'validation_failed', 'Не удалось прочитать форму.');
  }
}

function localePrefix(context: PublicModuleContext, locale: string) {
  return locale === context.site.defaultLocale ? '' : `/${encodeURIComponent(locale)}`;
}

function sendHtml(reply: FastifyReply, locale: string, page: RenderResult, status = 200) {
  return reply.code(status).type('text/html; charset=utf-8').send(
    `<!doctype html><html lang="${escapeHtml(locale)}"><head>${page.head}</head><body>${page.body}</body></html>`,
  );
}

export function registerSiteUsersPublic(
  app: FastifyInstance, context: PublicModuleContext, service: SiteUsersService, options: SiteUsersPublicOptions = {},
): void {
  const cookie = siteCookieOptions(context);
  const { site } = context;
  app.get<{ Params: { '*': string } }>('/site-users-assets/*', async (request, reply) => {
    const name = request.params['*'];
    const path = assets.get(name);
    if (!path) return reply.callNotFound();
    const content = await readFile(path);
    if (name.endsWith('.woff2')) return reply.type('font/woff2').send(content);
    return reply.type('text/css; charset=utf-8').send(
      name === 'zveno.css' ? content.toString('utf8').replace(/^@import[^\r\n]*\r?\n/, '') : content,
    );
  });

  app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('X-Robots-Tag', 'noindex, nofollow')
        .header('Content-Security-Policy', "script-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
      if (request.method !== 'POST') return;
      assertSiteOrigin(request, context.publicOrigin);
      const type = request.headers['content-type'] ?? '';
      if (!/^application\/x-www-form-urlencoded(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?\s*$/i.test(type)) {
        throw new ApiError(415, 'validation_failed', 'Отправьте данные из формы.');
      }
    });
    scope.addContentTypeParser(formContentType, { parseAs: 'buffer' }, (_request, body, done) => {
      try { done(null, parseForm(body)); }
      catch (error) { done(error as Error); }
    });
    scope.setErrorHandler((error, request, reply) => {
      const { locale, action } = request.routeOptions.config.siteUsersAccount ?? { locale: site.defaultLocale, action: 'login' };
      const copy = accountCopy(locale);
      const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
      const status = error instanceof ApiError ? error.status
        : typeof statusCode === 'number' && statusCode >= 400 && statusCode <= 499 ? statusCode : 500;
      if (status >= 500) request.log.error(requestLogFields(request, 'site_users_form_failed', { status }));
      const notice = status >= 500 ? copy.unavailable : status === 413 ? copy.tooLarge : copy.rejected;
      return sendHtml(reply, locale, renderAccountFallback({
        title: copy.errorTitle,
        notice,
        link: { href: `${localePrefix(context, locale)}/account/${action}`, label: copy.retry },
      }, site.name), status);
    });

    for (const locale of site.locales) {
      const prefix = localePrefix(context, locale);
      const copy = accountCopy(locale);
      const loginPath = `${prefix}/account/login`;
      const registerPath = `${prefix}/account/register`;
      const logoutPath = `${prefix}/account/logout`;

      scope.post<{ Body: AccountFormBody }>(logoutPath, {
        bodyLimit: SITE_AUTH_BODY_LIMIT, config: { siteUsersAccount: { locale, action: 'login' } },
      }, async (request, reply) => {
        await service.logout(request, request.body?.csrfToken ?? '');
        reply.clearCookie(SITE_SESSION_COOKIE, cookie);
        return reply.redirect(loginPath, 303);
      });

      for (const action of ['login', 'register'] as const) {
        const registering = action === 'register';
        const path = registering ? registerPath : loginPath;
        const config = { siteUsersAccount: { locale, action } };
        async function renderPage(request: FastifyRequest, reply: FastifyReply, failure?: {
          status: number; email: string; errors?: AccountErrors; notice?: string; verifiedCsrf?: string | null;
        }) {
          const session = failure?.verifiedCsrf === undefined ? await service.session(request) : null;
          const account: AccountPage = session && !failure ? {
            title: copy.account,
            session: { email: session.user.email, label: copy.session },
            form: { action: logoutPath, csrfToken: session.csrfToken, submit: copy.signOut },
            link: options.boardsEnabled ? { href: `${prefix}/boards`, label: copy.boards } : undefined,
          } : {
            title: copy[action],
            notice: failure?.notice,
            form: {
              action: path,
              csrfToken: failure?.verifiedCsrf ?? session?.csrfToken,
              submit: registering ? copy.signUp : copy.signIn,
              fields: credentialFields(copy, action, failure?.email ?? '', failure?.errors ?? {}),
            },
            link: registering ? { href: loginPath, label: copy.signIn } : { href: registerPath, label: copy.signUp },
          };
          const theme = await context.public.forRequest(request);
          let rendered: RenderResult;
          if (theme.supports?.(SITE_AUTH_TEMPLATE)) {
            const settings = await context.settings.getMany(['site.name', 'site.description'], locale);
            const title = `${account.title} · ${typeof settings['site.name'] === 'string' ? settings['site.name'] : site.name}`;
            const props: VisitorAuthTemplateProps = {
              account, entry: null, locale, site, settings, assetBase: theme.assetBase,
              translations: site.locales.map((language) => ({
                locale: language, label: language.toUpperCase(), href: `${localePrefix(context, language)}/account/${action}`,
              })),
              seo: { title, description: '', canonical: new URL(path, context.publicOrigin).href, noindex: true, alternates: [] },
            };
            rendered = await theme.render(SITE_AUTH_TEMPLATE, props);
          } else {
            rendered = renderAccountFallback(account, site.name);
          }
          return sendHtml(reply, locale, rendered, failure?.status);
        }

        scope.get(path, { config }, (request, reply) => renderPage(request, reply));
        scope.post<{ Body: AccountFormBody }>(path, { bodyLimit: SITE_AUTH_BODY_LIMIT, config }, async (request, reply) => {
          const { csrfToken = '', email = '', password = '' } = request.body ?? {};
          const parsed = (registering ? registerBody : loginBody).safeParse({ email, password });
          const safeEmail = email.trim().slice(0, EMAIL_MAX_LENGTH);
          if (!parsed.success) {
            const verifiedCsrf = await service.requireIssuanceCsrf(request, csrfToken);
            const errors: AccountErrors = {};
            for (const issue of parsed.error.issues) {
              if (issue.path[0] === 'email') errors.email = copy.emailInvalid;
              if (issue.path[0] === 'password') errors.password = registering ? copy.passwordHint : copy.passwordInvalid;
            }
            return renderPage(request, reply, { status: 422, email: safeEmail, errors, verifiedCsrf });
          }

          let session;
          try {
            session = await service[action](request, parsed.data, csrfToken);
          } catch (error) {
            if (error instanceof SiteUsersRateLimitError) {
              reply.header('Retry-After', String(error.retryAfterSeconds));
              return renderPage(request, reply, { status: 429, email: safeEmail, notice: copy.rateLimited });
            }
            if (error instanceof ApiError && error.code === 'email_taken') {
              return renderPage(request, reply, { status: error.status, email: safeEmail, errors: { email: copy.emailTaken } });
            }
            if (error instanceof ApiError && error.code === 'unauthenticated') {
              return renderPage(request, reply, { status: error.status, email: safeEmail, notice: copy.invalidLogin });
            }
            throw error;
          }
          reply.setCookie(SITE_SESSION_COOKIE, session.token, { ...cookie, maxAge: SITE_SESSION_MAX_AGE });
          return reply.redirect(loginPath, 303);
        });
      }
    }
  });
}
