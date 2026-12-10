import type { FastifyRequest } from 'fastify';
import { normalizeEmail } from '../../../packages/db/src/users.ts';
import { ApiError, type ModuleContext } from '../../../packages/module-kit/src/index.ts';
import type { SiteUser, SiteUsersStore } from './store.ts';

export const SITE_SESSION_COOKIE = 'zveno_site_session';
export const SITE_SESSION_MAX_AGE = 604800;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export type VisitorSession = { user: SiteUser; csrfToken: string; expiresAt: Date };
export type SiteUsers = {
  session(request: FastifyRequest): Promise<VisitorSession | null>;
  requireMutation(request: FastifyRequest, csrfToken?: string): Promise<SiteUser>;
  findByEmail(email: string): Promise<SiteUser | null>;
};

type CredentialsInput = { email: string; password: string };
type IssuedSession = VisitorSession & { token: string };
type PresentedSession = VisitorSession & { tokenHash: string };

export type SiteUsersService = SiteUsers & {
  requireIssuanceCsrf(request: FastifyRequest, csrfToken: string): Promise<string | null>;
  register(request: FastifyRequest, input: CredentialsInput, csrfToken?: string): Promise<IssuedSession>;
  login(request: FastifyRequest, input: CredentialsInput, csrfToken?: string): Promise<IssuedSession>;
  logout(request: FastifyRequest, csrfToken?: string): Promise<void>;
};

export class SiteUsersRateLimitError extends ApiError {
  constructor(readonly retryAfterSeconds: number) {
    super(429, 'rate_limited', 'Слишком много попыток. Повторите позже.');
  }
}

export function assertSiteOrigin(request: FastifyRequest, publicOrigin: string): void {
  const { rawHeaders } = request.raw;
  let origins = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    if (rawHeaders[index].toLowerCase() === 'origin') origins += 1;
  }
  if (origins !== 1 || request.headers.origin !== publicOrigin) {
    throw new ApiError(403, 'csrf_failed', 'Запрос отправлен с другого адреса.');
  }
}

export function unauthenticated(): ApiError {
  return new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
}

function securityUnavailable(): ApiError {
  return new ApiError(503, 'security_unavailable', 'Вход и регистрация временно недоступны.');
}

export function createSiteUsersService(context: ModuleContext, store: SiteUsersStore): SiteUsersService {
  const { credentials, publicOrigin, security } = context;
  const now = context.now ?? (() => new Date());

  async function presentedSession(request: FastifyRequest, forIssuance = false): Promise<PresentedSession | null> {
    const token = request.cookies[SITE_SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = credentials.hashSessionToken(token);
    let session;
    try {
      session = await store.findSession(tokenHash);
    } catch (error) {
      if (forIssuance) throw securityUnavailable();
      throw error;
    }
    if (!session || session.expiresAt.getTime() <= now().getTime()) return null;
    return { ...session, tokenHash, csrfToken: credentials.csrfTokenFor(token) };
  }

  async function mutationSession(
    request: FastifyRequest,
    options: { csrfToken?: string; forIssuance?: boolean } = {},
  ): Promise<PresentedSession | null> {
    assertSiteOrigin(request, publicOrigin);
    const session = await presentedSession(request, options.forIssuance);
    if (session) {
      const csrf = options.csrfToken ?? request.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || !credentials.safeEqual(csrf, session.csrfToken)) {
        throw new ApiError(403, 'csrf_failed', 'Сессия устарела. Обновите страницу и повторите.');
      }
    }
    return session;
  }

  async function consumeLimit(scope: string, key: string, limit: number): Promise<void> {
    if (!security) throw securityUnavailable();
    let result;
    try {
      result = await security.consumeRateLimit({
        scope, key: security.clientKey(key), limit, windowMs: RATE_LIMIT_WINDOW_MS,
      });
    } catch {
      throw securityUnavailable();
    }
    if (!result.allowed) throw new SiteUsersRateLimitError(result.retryAfterSeconds);
  }

  function newSession(at: Date) {
    const token = credentials.createSessionToken();
    return {
      token,
      csrfToken: credentials.csrfTokenFor(token),
      data: {
        tokenHash: credentials.hashSessionToken(token),
        expiresAt: new Date(at.getTime() + SITE_SESSION_MAX_AGE * 1000),
      },
    };
  }

  return {
    async session(request) {
      const session = await presentedSession(request);
      return session ? { user: session.user, csrfToken: session.csrfToken, expiresAt: session.expiresAt } : null;
    },
    async requireMutation(request, csrfToken) {
      const session = await mutationSession(request, { csrfToken });
      if (!session) throw unauthenticated();
      return session.user;
    },
    async findByEmail(email) {
      const user = await store.findByEmail(normalizeEmail(email));
      return user ? { id: user.id, email: user.email } : null;
    },
    async requireIssuanceCsrf(request, csrfToken) {
      const session = await mutationSession(request, { csrfToken, forIssuance: true });
      return session?.csrfToken ?? null;
    },
    async register(request, input, submittedCsrf) {
      const previous = await mutationSession(request, { csrfToken: submittedCsrf, forIssuance: true });
      await consumeLimit('site-users.register.ip', request.ip, 5);
      const passwordHash = await credentials.hashPassword(input.password);
      const createdAt = now();
      const { token, csrfToken, data } = newSession(createdAt);
      const user = await store.registerWithSession(
        { email: normalizeEmail(input.email), passwordHash, createdAt }, data, previous?.tokenHash ?? null,
      );
      if (!user) throw new ApiError(409, 'email_taken', 'Эта почта уже зарегистрирована.');
      return { user, csrfToken, token, expiresAt: data.expiresAt };
    },
    async login(request, input, submittedCsrf) {
      const previous = await mutationSession(request, { csrfToken: submittedCsrf, forIssuance: true });
      const email = normalizeEmail(input.email);
      await consumeLimit('site-users.login.ip', request.ip, 20);
      await consumeLimit('site-users.login.email-ip', JSON.stringify([request.ip, email]), 5);
      const found = await store.findByEmail(email);
      const valid = await credentials.verifyPassword(found?.passwordHash ?? null, input.password);
      if (!found || !valid) throw new ApiError(401, 'unauthenticated', 'Неверная почта или пароль.');
      const { token, csrfToken, data } = newSession(now());
      await store.replaceSession(found.id, data, previous?.tokenHash ?? null);
      return { user: { id: found.id, email: found.email }, csrfToken, token, expiresAt: data.expiresAt };
    },
    async logout(request, csrfToken) {
      const session = await mutationSession(request, { csrfToken });
      if (session) await store.deleteSession(session.tokenHash);
    },
  };
}
