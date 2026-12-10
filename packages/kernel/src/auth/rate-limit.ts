import type { AuthStore, FailureCount } from './store.ts';

export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const PAIR_LIMIT = 5;
export const IP_LIMIT = 20;
export const FAILURE_RETENTION_MS = 24 * 60 * 60 * 1000;

export type LoginGate =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

function retryAfter(failures: FailureCount, now: Date): number {
  const oldest = failures.oldest ?? now;
  return Math.max(1, Math.ceil((oldest.getTime() + LOGIN_WINDOW_MS - now.getTime()) / 1000));
}

export async function checkLoginAllowed(
  store: AuthStore,
  email: string,
  ip: string,
  now: Date,
): Promise<LoginGate> {
  const since = new Date(now.getTime() - LOGIN_WINDOW_MS);
  const pair = await store.countFailures({ email, ip, since });
  if (pair.count >= PAIR_LIMIT) return { allowed: false, retryAfterSeconds: retryAfter(pair, now) };
  const byIp = await store.countFailures({ ip, since });
  if (byIp.count >= IP_LIMIT) return { allowed: false, retryAfterSeconds: retryAfter(byIp, now) };
  return { allowed: true };
}

export async function recordLoginFailure(
  store: AuthStore,
  email: string,
  ip: string,
  now: Date,
): Promise<void> {
  await store.deleteFailuresBefore(new Date(now.getTime() - FAILURE_RETENTION_MS));
  await store.recordFailure(email, ip, now);
}
