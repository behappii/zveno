import { eq, inArray, lte } from 'drizzle-orm';
import type { Database } from '../../../packages/db/src/index.ts';
import { siteUsers, siteUserSessions } from './schema.ts';
import type { NewSession, NewSiteUser, SiteUsersStore } from './store.ts';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
const userFields = { id: siteUsers.id, email: siteUsers.email };

async function withSafeError<T>(message: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    // Ошибка Drizzle может содержать значения параметров запроса.
    throw new Error(message);
  }
}

export class PostgresSiteUsersStore implements SiteUsersStore {
  constructor(
    private readonly db: Database,
    private readonly now: () => Date = () => new Date(),
  ) {}

  findByEmail(email: string) {
    return withSafeError('Could not read visitor account', async () => {
      const [row] = await this.db.select({ ...userFields, passwordHash: siteUsers.passwordHash })
        .from(siteUsers).where(eq(siteUsers.email, email)).limit(1);
      return row ?? null;
    });
  }

  findSession(tokenHash: string) {
    return withSafeError('Could not read visitor session', async () => {
      const [row] = await this.db.select({ user: userFields, expiresAt: siteUserSessions.expiresAt })
        .from(siteUserSessions)
        .innerJoin(siteUsers, eq(siteUsers.id, siteUserSessions.userId))
        .where(eq(siteUserSessions.tokenHash, tokenHash)).limit(1);
      return row ?? null;
    });
  }

  registerWithSession(input: NewSiteUser, session: NewSession, replacedHash: string | null) {
    return withSafeError('Could not write visitor account and session', () => this.db.transaction(async (tx) => {
      const [user] = await tx.insert(siteUsers).values(input)
        .onConflictDoNothing({ target: siteUsers.email }).returning(userFields);
      if (!user) return null;
      await this.writeSession(tx, user.id, session, replacedHash);
      return user;
    }));
  }

  replaceSession(userId: number, session: NewSession, replacedHash: string | null) {
    return withSafeError('Could not write visitor session', () => this.db.transaction(
      (tx) => this.writeSession(tx, userId, session, replacedHash),
    ));
  }

  deleteSession(tokenHash: string) {
    return withSafeError('Could not delete visitor session', async () => {
      await this.db.delete(siteUserSessions).where(eq(siteUserSessions.tokenHash, tokenHash));
    });
  }

  private async writeSession(tx: Transaction, userId: number, session: NewSession, replacedHash: string | null) {
    if (replacedHash !== null) {
      await tx.delete(siteUserSessions).where(eq(siteUserSessions.tokenHash, replacedHash));
    }
    await tx.insert(siteUserSessions).values({ ...session, userId });
    const expired = tx.select({ tokenHash: siteUserSessions.tokenHash })
      .from(siteUserSessions)
      .where(lte(siteUserSessions.expiresAt, this.now()))
      .orderBy(siteUserSessions.expiresAt)
      .limit(100)
      .for('update', { skipLocked: true });
    await tx.delete(siteUserSessions).where(inArray(siteUserSessions.tokenHash, expired));
  }
}
