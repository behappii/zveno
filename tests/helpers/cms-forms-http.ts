import Fastify, { type FastifyServerOptions } from 'fastify';
import { validatorCompiler } from 'fastify-type-provider-zod';
import { createSignedTokenService } from '../../packages/kernel/src/http/signed-token.ts';
import { createRequestRateLimiter } from '../../packages/kernel/src/http/rate-limit.ts';
import { registerContactRoutes } from '../../modules/cms/src/forms/routes.ts';
import { createFormService } from '../../modules/cms/src/forms/service.ts';
import type { FormSubmissionInput } from '../../modules/cms/src/forms/types.ts';
import { registerAuth } from '../../packages/kernel/src/auth/plugin.ts';
import { PermissionRegistry } from '../../packages/kernel/src/auth/permissions.ts';
import { MemoryAuthStore } from '../../packages/kernel/src/auth/store.ts';
import { createSessionToken, csrfTokenFor, hashSessionToken, safeEqual } from '../../packages/kernel/src/auth/sessions.ts';
import { hashPassword, verifyPassword } from '../../packages/kernel/src/auth/passwords.ts';
import type { PublicServices } from '../../packages/module-kit/src/index.ts';
import { MemorySettingsStore } from '../../packages/kernel/src/settings/store.ts';

export const formOrigin = 'http://127.0.0.1';
export const formSecret = 'ab'.repeat(32);
export const formConsent = Object.fromEntries(['ru', 'en', 'fr'].map((locale) => [locale, { text: `Fixture consent ${locale}`, privacyUrl: '/privacy' }]));
export function htmlToken(html: string): string {
  const match = html.match(/<input\b(?=[^>]*name="token")(?=[^>]*value="([^"]+)")[^>]*>/);
  if (!match) throw new Error('Missing hidden form token');
  return match[1];
}
export async function formsHttp(options: { logger?: FastifyServerOptions['logger']; fault?: boolean; theme?: PublicServices; siteDataFault?: boolean } = {}) {
  let at = new Date('2026-11-08T00:00:00Z');
  const rows: FormSubmissionInput[] = [];
  const buckets = new Map<string, number>();
  const control = { fault: options.fault ?? false, rateFault: false };
  const signer = createSignedTokenService({ secret: formSecret, now: () => at });
  const limiter = createRequestRateLimiter({ now: () => at, store: { consume: async (input) => {
    if (control.rateFault) throw new Error('PRIVATE_RATE_FAULT');
    const window = Math.floor(input.now.getTime() / input.windowMs);
    const key = `${input.scope}:${input.key}:${window}`;
    const n = (buckets.get(key) ?? 0) + 1; buckets.set(key, n);
    return { allowed: n <= input.limit, retryAfterSeconds: n <= input.limit ? 0 : Math.max(1, Math.ceil(((window + 1) * input.windowMs - input.now.getTime()) / 1000)) };
  } } });
  const app = Fastify({ logger: options.logger ?? false });
  app.setValidatorCompiler(validatorCompiler);
  const authStore = new MemoryAuthStore();
  authStore.users.push({ id: 1, email: 'admin@fixture.local', passwordHash: null, role: 'admin' });
  await authStore.createSession({
    tokenHash: hashSessionToken('fixture-session'), createdAt: at, expiresAt: new Date('2027-01-01'),
  }, authStore.users[0]);
  const auth = await registerAuth(app, { store: authStore, permissions: new PermissionRegistry([]), publicOrigin: formOrigin, secureCookies: false, now: () => at });
  app.post('/api/probe/protected', { preHandler: auth.requireUser }, async () => ({ ok: true }));
  const service = createFormService({ locales: ['ru', 'en', 'fr'], store: { insertOnce: async (input) => {
    if (control.fault) throw new Error(`SQL secret ${input.email} ${input.message}`);
    let index = rows.findIndex((row) => row.nonceHash === input.nonceHash);
    if (index < 0) { rows.push(input); index = rows.length - 1; }
    return { id: index + 1 };
  } } });
  await registerContactRoutes(app, {
    publicOrigin: formOrigin, site: { name: 'Fixture', locales: ['ru', 'en', 'fr'], defaultLocale: 'ru' },
    public: { async forRequest() {
      return options.theme ?? { assetBase: '/fixture', supports: () => false, render: () => { throw new Error('Unexpected theme render'); } };
    } },
    db: null, auth, settings: new MemorySettingsStore(), security: { ...signer, ...limiter },
    credentials: { hashPassword, verifyPassword, createSessionToken, hashSessionToken, csrfTokenFor, safeEqual, secureCookies: false },
    realtime: { async publish() { throw new Error('Unexpected realtime publication'); } },
    islands: { render() { throw new Error('Unexpected island render'); } },
    media: { resolve: async () => new Map(), exists: async () => new Set() },
  }, { service, consent: formConsent, now: () => at,
    siteData: async () => {
      if (options.siteDataFault) throw new Error('PRIVATE_SITE_DATA');
      return { values: { title: 'Fixture' }, menus: { header: [], footer: [] } };
    },
  });
  return { app, rows, signer, control, setTime: (next: Date) => { at = next; } };
}
