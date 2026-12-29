import { and, count, eq, getTableColumns, gte, isNull, lt, lte, min, or, sql } from 'drizzle-orm';
import {
  loginAttempts,
  sessions,
  users,
  type Database,
} from '@zveno/db';
import { isRole } from '@zveno/module-kit';
import { SESSION_ABSOLUTE_TTL_MS } from './sessions.ts';
import {
  matchesVerifiedUser,
  type AuthStore,
  type FailureCount,
  type NewSession,
  type StoredSession,
  type StoredUser,
} from './store.ts';

type UserRow = typeof users.$inferSelect;

// A non-owner has no epoch, including ordinary sessions issued before the
// migration. The session lookup compares that nullable value in one snapshot.
const ownerEpoch = sql<string | null>`(SELECT epoch FROM extension_site WHERE owner_id = users.id)`;
const account = { ...getTableColumns(users), ownerEpoch };

function toStoredUser(row: UserRow & { ownerEpoch: string | null }): StoredUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    ...(row.ownerEpoch && { ownerEpoch: row.ownerEpoch }),
    // CHECK в базе не допускает других значений; запасной вариант — минимальная роль.
    role: isRole(row.role) ? row.role : 'author',
  };
}

export class PostgresAuthStore implements AuthStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async findUserByEmail(email: string) {
    const [row] = await this.db.select(account).from(users).where(eq(users.email, email)).limit(1);
    return row ? toStoredUser(row) : null;
  }

  async findUserById(id: number) {
    const [row] = await this.db.select(account).from(users).where(eq(users.id, id)).limit(1);
    return row ? toStoredUser(row) : null;
  }

  async createSession(session: NewSession, verified: StoredUser) {
    return this.db.transaction(async (tx) => {
      // Password verification runs outside the transaction. Recheck under the
      // same lock as password/role/owner changes and hold it through the INSERT.
      const [row] = await tx.select().from(users).where(eq(users.id, verified.id)).for('update');
      if (!row) return false;
      // READ COMMITTED gives this statement a fresh snapshot after the lock wait.
      const [owner] = await tx.execute<{ epoch: string }>(sql`SELECT epoch FROM extension_site WHERE owner_id = ${row.id}`);
      const current = toStoredUser({ ...row, ownerEpoch: owner?.epoch ?? null });
      if (!matchesVerifiedUser(current, verified)) return false;
      await tx.insert(sessions).values({
        ...session, userId: row.id, roleAtLogin: row.role, ownerEpoch: current.ownerEpoch,
      });
      return true;
    }, { isolationLevel: 'read committed' });
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const [row] = await this.db.select({
      createdAt: sessions.createdAt, expiresAt: sessions.expiresAt,
      id: users.id, email: users.email, role: users.role,
      ownerEpoch: sessions.ownerEpoch,
    }).from(sessions)
      .innerJoin(users, and(eq(users.id, sessions.userId), eq(users.role, sessions.roleAtLogin)))
      .where(and(eq(sessions.tokenHash, tokenHash),
        sql`${sessions.ownerEpoch} IS NOT DISTINCT FROM ${ownerEpoch}`)).limit(1);
    if (!row || !isRole(row.role)) return null;
    return {
      tokenHash, createdAt: row.createdAt, expiresAt: row.expiresAt,
      user: { id: row.id, email: row.email, role: row.role, ...(row.ownerEpoch && { ownerEpoch: row.ownerEpoch }) },
    };
  }

  async extendSession(tokenHash: string, expiresAt: Date) {
    await this.db.update(sessions).set({ expiresAt })
      .where(and(eq(sessions.tokenHash, tokenHash), lt(sessions.expiresAt, expiresAt)));
  }

  async deleteSession(tokenHash: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteExpiredSessions(now: Date) {
    await this.db.delete(sessions).where(or(
      isNull(sessions.roleAtLogin),
      lte(sessions.expiresAt, now),
      lte(sessions.createdAt, new Date(now.getTime() - SESSION_ABSOLUTE_TTL_MS)),
    ));
  }

  async recordFailure(email: string, ip: string, at: Date) {
    await this.db.insert(loginAttempts).values({ email, ip, createdAt: at });
  }

  async countFailures(query: { email?: string; ip: string; since: Date }): Promise<FailureCount> {
    const [row] = await this.db
      .select({ count: count(), oldest: min(loginAttempts.createdAt) })
      .from(loginAttempts)
      .where(and(
        eq(loginAttempts.ip, query.ip),
        gte(loginAttempts.createdAt, query.since),
        query.email === undefined ? undefined : eq(loginAttempts.email, query.email),
      ));
    return {
      count: Number(row?.count ?? 0),
      oldest: row?.oldest ? new Date(row.oldest) : null,
    };
  }

  async clearFailures(email: string, ip: string) {
    await this.db.delete(loginAttempts)
      .where(and(eq(loginAttempts.email, email), eq(loginAttempts.ip, ip)));
  }

  async deleteFailuresBefore(before: Date) {
    await this.db.delete(loginAttempts).where(lt(loginAttempts.createdAt, before));
  }
}
