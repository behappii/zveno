import type { Role } from '@zveno/module-kit';
import { SESSION_ABSOLUTE_TTL_MS } from './sessions.ts';

export type StoredUser = {
  id: number;
  email: string;
  passwordHash: string | null;
  role: Role;
  /** Present only for the current site owner. Never supplied by a client. */
  ownerEpoch?: string;
};

export type NewSession = {
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
};

export type StoredSession = NewSession & { user: Omit<StoredUser, 'passwordHash'> };

export function matchesVerifiedUser(current: StoredUser, verified: StoredUser): boolean {
  return current.id === verified.id && current.email === verified.email
    && current.ownerEpoch === verified.ownerEpoch
    && current.role === verified.role && current.passwordHash === verified.passwordHash;
}

export type FailureCount = {
  count: number;
  oldest: Date | null;
};

export interface AuthStore {
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(id: number): Promise<StoredUser | null>;
  /** Recheck the verified account and issue a session atomically with respect to revocation. */
  createSession(session: NewSession, verified: StoredUser): Promise<boolean>;
  /** Read both together. Reject a missing or changed login role and any mismatch in the owner epoch. */
  findSession(tokenHash: string): Promise<StoredSession | null>;
  extendSession(tokenHash: string, expiresAt: Date): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteExpiredSessions(now: Date): Promise<void>;
  recordFailure(email: string, ip: string, at: Date): Promise<void>;
  countFailures(query: { email?: string; ip: string; since: Date }): Promise<FailureCount>;
  clearFailures(email: string, ip: string): Promise<void>;
  deleteFailuresBefore(before: Date): Promise<void>;
}

type Failure = { email: string; ip: string; at: Date };

export class MemoryAuthStore implements AuthStore {
  readonly users: StoredUser[] = [];
  private readonly sessions = new Map<string, { user: StoredUser; createdAt: number; expiresAt: number }>();
  private failures: Failure[] = [];

  async findUserByEmail(email: string) {
    const user = this.users.find((user) => user.email === email);
    return user ? { ...user } : null;
  }

  async findUserById(id: number) {
    const user = this.users.find((user) => user.id === id);
    return user ? { ...user } : null;
  }

  async createSession(session: NewSession, verified: StoredUser) {
    const current = this.users.find((user) => user.id === verified.id);
    if (!current || !matchesVerifiedUser(current, verified)) return false;
    this.sessions.set(session.tokenHash, {
      user: { ...current }, createdAt: session.createdAt.getTime(), expiresAt: session.expiresAt.getTime(),
    });
    return true;
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    const current = this.users.find((user) => user.id === session.user.id);
    if (!current || !matchesVerifiedUser(current, session.user)) {
      this.sessions.delete(tokenHash);
      return null;
    }
    const { id, email, role, ownerEpoch } = current;
    return {
      tokenHash, user: { id, email, role, ...(ownerEpoch && { ownerEpoch }) },
      createdAt: new Date(session.createdAt), expiresAt: new Date(session.expiresAt),
    };
  }

  async extendSession(tokenHash: string, expiresAt: Date) {
    const session = this.sessions.get(tokenHash);
    if (session) session.expiresAt = Math.max(session.expiresAt, expiresAt.getTime());
  }

  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }

  async deleteExpiredSessions(now: Date) {
    const at = now.getTime();
    for (const [tokenHash, session] of this.sessions) {
      if (session.expiresAt <= at || session.createdAt + SESSION_ABSOLUTE_TTL_MS <= at) {
        this.sessions.delete(tokenHash);
      }
    }
  }

  async recordFailure(email: string, ip: string, at: Date) {
    this.failures.push({ email, ip, at });
  }

  async countFailures(query: { email?: string; ip: string; since: Date }) {
    const matched = this.failures.filter((failure) =>
      failure.ip === query.ip
      && failure.at.getTime() >= query.since.getTime()
      && (query.email === undefined || failure.email === query.email));
    const oldest = matched.reduce<Date | null>(
      (earliest, failure) => (!earliest || failure.at < earliest ? failure.at : earliest),
      null,
    );
    return { count: matched.length, oldest };
  }

  async clearFailures(email: string, ip: string) {
    this.failures = this.failures.filter((failure) => failure.email !== email || failure.ip !== ip);
  }

  async deleteFailuresBefore(before: Date) {
    this.failures = this.failures.filter((failure) => failure.at.getTime() >= before.getTime());
  }
}
