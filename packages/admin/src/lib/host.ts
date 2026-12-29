import { get, writable } from 'svelte/store';
import { createApiClient } from './api.ts';
import { session, type Session } from './session.ts';

export { ApiFailure } from './api.ts';
export { canLeave, link, location, navigate, navigateUnguarded, setNavigationGuard } from './location.ts';
export { can, session, type Session } from './session.ts';

export const staleGeneration = writable(false);
export const api = createApiClient({
  fetch: (input, init) => fetch(input, init),
  getCsrfToken: () => get(session)?.csrfToken ?? null,
  onUnauthenticated: () => session.set(null),
  onStaleGeneration: () => staleGeneration.set(true),
});

// Восстанавливает сессию по cookie при открытии админки.
export async function bootSession(): Promise<void> {
  try {
    session.set(await api.get<Session>('/api/auth/session'));
  } catch {
    session.set(null);
  }
}
