import { writable } from 'svelte/store';
import type { AuthUser } from '@zveno/module-kit';

export type Session = { user: AuthUser; csrfToken: string };

export const session = writable<Session | null>(null);

export function can(user: Pick<AuthUser, 'permissions'> | null, permission: string): boolean {
  return Boolean(user?.permissions.includes(permission));
}
