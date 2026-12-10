import { eq } from 'drizzle-orm';
import type { Role } from '../../module-kit/src/index.ts';
import type { Database } from './index.ts';
import { sessions, users } from './schema.ts';

export type UserInput = {
  email: string;
  role: Role;
  passwordHash: string | null;
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createUser(db: Database, input: UserInput): Promise<{ id: number }> {
  const email = normalizeEmail(input.email);
  const [row] = await db.insert(users)
    .values({ email, role: input.role, passwordHash: input.passwordHash })
    .onConflictDoNothing({ target: users.email })
    .returning({ id: users.id });
  if (!row) throw new Error('Пользователь с такой почтой уже есть.');
  return row;
}

export async function findUserByEmail(
  db: Database,
  email: string,
): Promise<{ id: number; email: string; role: Role; passwordHash: string | null } | null> {
  const [row] = await db.select({
    id: users.id,
    email: users.email,
    role: users.role,
    passwordHash: users.passwordHash,
  }).from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  return row ? { ...row, role: row.role as Role } : null;
}

export async function setUserPassword(
  db: Database,
  email: string,
  passwordHash: string,
): Promise<boolean> {
  const [row] = await db.update(users)
    .set({ passwordHash })
    .where(eq(users.email, normalizeEmail(email)))
    .returning({ id: users.id });
  if (!row) return false;
  await db.delete(sessions).where(eq(sessions.userId, row.id));
  return true;
}

export async function setUserRole(db: Database, email: string, role: Role): Promise<boolean> {
  const rows = await db.update(users)
    .set({ role })
    .where(eq(users.email, normalizeEmail(email)))
    .returning({ id: users.id });
  return rows.length > 0;
}
