import type { Database } from '../../packages/db/src/index.ts';
import {
  createUser,
  findUserByEmail,
  setUserPassword,
  setUserRole,
} from '../../packages/db/src/users.ts';
import { hashPassword, verifyPassword } from '../../packages/kernel/src/auth/passwords.ts';
import type { Role } from '../../packages/module-kit/src/index.ts';

export type SeedUser = { email: string; role: Role };

export const defaultSeedUsers: readonly SeedUser[] = [
  { email: 'admin@zveno.local', role: 'admin' },
  { email: 'editor@zveno.local', role: 'editor' },
  { email: 'author@zveno.local', role: 'author' },
];

export type SeedUsersResult = { created: number; passwordSet: number; unchanged: number };

// Повторный запуск не ломает существующие учётные записи: пароль без
// DEV_SEED_PASSWORD не трогается, совпадающий хэш и сессии сохраняются.
export async function seedUsers(
  db: Database,
  seedList: readonly SeedUser[],
  seedPassword: string | null,
): Promise<SeedUsersResult> {
  const result: SeedUsersResult = { created: 0, passwordSet: 0, unchanged: 0 };
  for (const seed of seedList) {
    const existing = await findUserByEmail(db, seed.email);
    if (!existing) {
      const passwordHash = seedPassword ? await hashPassword(seedPassword) : null;
      await createUser(db, { email: seed.email, role: seed.role, passwordHash });
      result.created += 1;
      continue;
    }
    if (existing.role !== seed.role) await setUserRole(db, seed.email, seed.role);
    if (seedPassword && !await verifyPassword(existing.passwordHash, seedPassword)) {
      await setUserPassword(db, seed.email, await hashPassword(seedPassword));
      result.passwordSet += 1;
    } else {
      result.unchanged += 1;
    }
  }
  return result;
}
