import { and, count, eq, gte, lt, lte, min } from 'drizzle-orm';
import {
  loginAttempts,
  sessions,
  users,
  type Database,
} from '../../../db/src/index.ts';
import { isRole } from '../../../module-kit/src/index.ts';
import type { AuthStore, FailureCount, StoredSession, StoredUser } from './store.ts';

type UserRow = typeof users.$inferSelect;

function toStoredUser(row: UserRow): StoredUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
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
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ? toStoredUser(row) : null;
  }

  async findUserById(id: number) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ? toStoredUser(row) : null;
  }

  async createSession(session: StoredSession) {
    await this.db.insert(sessions).values(session);
  }

  async findSession(tokenHash: string) {
    const [row] = await this.db.select().from(sessions)
      .where(eq(sessions.tokenHash, tokenHash)).limit(1);
    return row ? { userId: row.userId, tokenHash: row.tokenHash, expiresAt: row.expiresAt } : null;
  }

  async extendSession(tokenHash: string, expiresAt: Date) {
    await this.db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteSession(tokenHash: string) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async deleteExpiredSessions(now: Date) {
    await this.db.delete(sessions).where(lte(sessions.expiresAt, now));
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
