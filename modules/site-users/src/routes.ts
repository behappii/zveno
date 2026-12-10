import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { ModuleContext } from '../../../packages/module-kit/src/index.ts';
import { SITE_AUTH_BODY_LIMIT, loginBody, registerBody, siteCookieOptions } from './http.ts';
import {
  SITE_SESSION_COOKIE,
  SITE_SESSION_MAX_AGE,
  SiteUsersRateLimitError,
  assertSiteOrigin,
  unauthenticated,
  type SiteUsersService,
  type VisitorSession,
} from './service.ts';

function sessionBody({ user, csrfToken }: VisitorSession) {
  return { user: { id: user.id, email: user.email }, csrfToken };
}

export function registerSiteUsersRoutes(app: FastifyInstance, context: ModuleContext, service: SiteUsersService): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const cookieOptions = siteCookieOptions(context);

  routes.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (request.method === 'POST') assertSiteOrigin(request, context.publicOrigin);
  });

  routes.addHook('onError', async (_request, reply, error) => {
    if (error instanceof SiteUsersRateLimitError) {
      reply.header('Retry-After', String(error.retryAfterSeconds));
    }
  });

  routes.post('/auth/register', { bodyLimit: SITE_AUTH_BODY_LIMIT, schema: { body: registerBody } }, async (request, reply) => {
    const session = await service.register(request, request.body);
    reply.setCookie(SITE_SESSION_COOKIE, session.token, { ...cookieOptions, maxAge: SITE_SESSION_MAX_AGE });
    return reply.code(201).send(sessionBody(session));
  });

  routes.post('/auth/login', { bodyLimit: SITE_AUTH_BODY_LIMIT, schema: { body: loginBody } }, async (request, reply) => {
    const session = await service.login(request, request.body);
    reply.setCookie(SITE_SESSION_COOKIE, session.token, { ...cookieOptions, maxAge: SITE_SESSION_MAX_AGE });
    return sessionBody(session);
  });

  routes.get('/auth/session', async (request) => {
    const session = await service.session(request);
    if (!session) throw unauthenticated();
    return sessionBody(session);
  });

  routes.post('/auth/logout', async (request, reply) => {
    await service.logout(request);
    reply.clearCookie(SITE_SESSION_COOKIE, cookieOptions);
    return reply.code(204).send();
  });
}
