import { z } from 'zod';
import { normalizeEmail } from '../../../packages/db/src/users.ts';
import type { ModuleContext } from '../../../packages/module-kit/src/index.ts';
import { EMAIL_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './auth-contract.ts';

export const SITE_AUTH_BODY_LIMIT = 8 * 1024;

export const loginBody = z.strictObject({
  email: z.string().transform(normalizeEmail).pipe(z.email().max(EMAIL_MAX_LENGTH)),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export const registerBody = loginBody.extend({
  password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export function siteCookieOptions(context: ModuleContext) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: context.credentials.secureCookies,
  };
}
