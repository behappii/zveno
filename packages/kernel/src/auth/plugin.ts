import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  ApiError,
  type AuthUser,
  type ModuleAuth,
  type RouteGuard,
} from '../../../module-kit/src/index.ts';
import { KeyLock } from './key-lock.ts';
import { verifyPassword } from './passwords.ts';
import type { PermissionRegistry } from './permissions.ts';
import { checkLoginAllowed, recordLoginFailure } from './rate-limit.ts';
import {
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_COOKIE,
  SESSION_RENEW_BELOW_MS,
  SESSION_TTL_MS,
  createSessionToken,
  csrfTokenFor,
  hashSessionToken,
  safeEqual,
} from './sessions.ts';
import type { AuthStore, StoredSession } from './store.ts';

export type AuthOptions = {
  store: AuthStore;
  permissions: PermissionRegistry;
  publicOrigin: string;
  secureCookies: boolean;
  now?: () => Date;
};

declare module 'fastify' {
  interface FastifyRequest {
    sessionToken: string | null;
  }
}

const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const loginPath = '/api/auth/login';

const loginBody = z.object({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(1024),
});

export async function registerAuth(app: FastifyInstance, options: AuthOptions): Promise<ModuleAuth> {
  const { store, permissions } = options;
  const now = options.now ?? (() => new Date());
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: options.secureCookies,
    maxAge: SESSION_TTL_MS / 1000,
  };
  const toAuthUser = (user: StoredSession['user']): AuthUser => ({
    id: user.id,
    email: user.email,
    role: user.role,
    permissions: permissions.forRole(user.role),
  });

  async function readSession(token: string, reply?: FastifyReply): Promise<AuthUser | null> {
    const tokenHash = hashSessionToken(token);
    const session = await store.findSession(tokenHash);
    if (!session) return null;
    const at = now().getTime();
    const expires = session.expiresAt.getTime();
    const deadline = session.createdAt.getTime() + SESSION_ABSOLUTE_TTL_MS;
    if (!(at < expires && at < deadline)) return null;
    const next = Math.min(at + SESSION_TTL_MS, deadline);
    if (reply && expires - at < SESSION_RENEW_BELOW_MS && next > expires) {
      await store.extendSession(tokenHash, new Date(next));
      reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: Math.floor((next - at) / 1000) });
    }
    return toAuthUser(session.user);
  }

  // Несколько экземпляров сервера по-прежнему ограничивает общая таблица;
  // гонка там не шире одного обращения к базе.
  const loginLock = new KeyLock();

  await app.register(cookie);
  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onRequest', async (request, reply) => {
    // Решение принимает по найденному маршруту: роутер раскодирует %-последовательности,
    // а сырой URL — нет. Без маршрута запрос закончится 404.
    const pattern = request.routeOptions.url;
    if (!pattern?.startsWith('/api/')) return;
    const isMutation = mutating.has(request.method);

    if (isMutation && request.headers.origin !== options.publicOrigin) {
      // Куки и токены в журнал не попадают; Origin — не секрет, а причина отказа.
      request.log.warn({
        expectedOrigin: options.publicOrigin,
        receivedOrigin: request.headers.origin ?? null,
        url: pattern,
      }, 'Origin does not match PUBLIC_ORIGIN; open the admin at the configured address');
      throw new ApiError(
        403,
        'csrf_failed',
        'Запрос отправлен с другого адреса. Откройте админку по адресу, заданному на сервере (PUBLIC_ORIGIN).',
      );
    }

    // Страница входа не знает CSRF-значения старой сессии, её защищает проверка Origin.
    if (pattern === loginPath) return;
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;
    request.user = await readSession(token, reply);
    if (!request.user) return;
    request.sessionToken = token;
    if (isMutation) {
      const header = request.headers['x-csrf-token'];
      if (typeof header !== 'string' || !safeEqual(header, csrfTokenFor(request.sessionToken))) {
        throw new ApiError(403, 'csrf_failed', 'Сессия устарела. Обновите страницу и повторите.');
      }
    }
  });

  const noStore = (reply: { header: (name: string, value: string) => unknown }) => {
    reply.header('Cache-Control', 'no-store');
  };

  app.post(loginPath, { schema: { body: loginBody } }, async (request, reply) => {
    noStore(reply);
    const input = request.body as z.infer<typeof loginBody>;
    const email = input.email.trim().toLowerCase();
    const at = now();

    // Попытка резервируется до проверки пароля, а все попытки одного IP идут по очереди:
    // проверка медленная, и параллельные запросы иначе все прошли бы шлагбаум до записи
    // первой неудачи. Успешный вход затем снимает резерв, поэтому параллельные верные
    // входы не блокируют друг друга.
    const outcome = await loginLock.run(request.ip, async () => {
      const gate = await checkLoginAllowed(store, email, request.ip, at);
      if (!gate.allowed) return { blocked: gate.retryAfterSeconds } as const;
      await recordLoginFailure(store, email, request.ip, at);
      const found = await store.findUserByEmail(email);
      const valid = await verifyPassword(found?.passwordHash ?? null, input.password);
      if (!found || !valid) return { user: null } as const;
      const createdAt = now();
      await store.deleteExpiredSessions(createdAt);
      const token = createSessionToken();
      const issued = await store.createSession({
        tokenHash: hashSessionToken(token), createdAt,
        expiresAt: new Date(createdAt.getTime() + SESSION_TTL_MS),
      }, found);
      if (!issued) return { user: null } as const;
      await store.clearFailures(email, request.ip);
      return { user: found, token } as const;
    });
    if ('blocked' in outcome) {
      reply.header('Retry-After', String(outcome.blocked));
      throw new ApiError(429, 'rate_limited', 'Слишком много попыток. Повторите позже.');
    }
    const { user, token } = outcome;
    if (!user) throw new ApiError(401, 'unauthenticated', 'Неверная почта или пароль');
    reply.setCookie(SESSION_COOKIE, token, cookieOptions);
    return { user: toAuthUser(user), csrfToken: csrfTokenFor(token) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionToken) await store.deleteSession(hashSessionToken(request.sessionToken));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  app.get('/api/auth/session', async (request, reply) => {
    noStore(reply);
    if (!request.user || !request.sessionToken) {
      throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
    }
    return { user: request.user, csrfToken: csrfTokenFor(request.sessionToken) };
  });

  const requireUser: RouteGuard = async (request) => {
    if (!request.user) throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
  };

  return {
    async sessionUser(request) {
      const token = request.cookies[SESSION_COOKIE];
      return token ? readSession(token) : null;
    },
    requireUser,
    requirePermission(name: string): RouteGuard {
      if (!permissions.has(name)) throw new Error(`Unknown permission: ${name}`);
      return async (request) => {
        if (!request.user) throw new ApiError(401, 'unauthenticated', 'Войдите, чтобы продолжить.');
        if (!permissions.allows(request.user.role, name)) {
          throw new ApiError(403, 'forbidden', 'Недостаточно прав для этого действия.');
        }
      };
    },
  };
}
