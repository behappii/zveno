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

async function updateCredentials(
  db: Database,
  email: string,
  change: { passwordHash: string } | { role: Role },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Login takes the same user lock before inserting its session.
    const [row] = await tx.select({ id: users.id, role: users.role }).from(users)
      .where(eq(users.email, normalizeEmail(email))).for('update');
    if (!row) return false;
    if ('role' in change && row.role === change.role) return true;
    await tx.update(users).set(change).where(eq(users.id, row.id));
    await tx.delete(sessions).where(eq(sessions.userId, row.id));
    return true;
  });
}

export function setUserPassword(db: Database, email: string, passwordHash: string): Promise<boolean> {
  return updateCredentials(db, email, { passwordHash });
}

export function setUserRole(db: Database, email: string, role: Role): Promise<boolean> {
  return updateCredentials(db, email, { role });
}
