import type { Role } from '../../../module-kit/src/index.ts';

export type StoredUser = {
  id: number;
  email: string;
  passwordHash: string | null;
  role: Role;
};

export type StoredSession = {
  userId: number;
  tokenHash: string;
  expiresAt: Date;
};

export type FailureCount = {
  count: number;
  oldest: Date | null;
};

export interface AuthStore {
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(id: number): Promise<StoredUser | null>;
  createSession(session: StoredSession): Promise<void>;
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
  private readonly sessions = new Map<string, StoredSession>();
  private failures: Failure[] = [];

  async findUserByEmail(email: string) {
    return this.users.find((user) => user.email === email) ?? null;
  }

  async findUserById(id: number) {
    return this.users.find((user) => user.id === id) ?? null;
  }

  async createSession(session: StoredSession) {
    this.sessions.set(session.tokenHash, { ...session });
  }

  async findSession(tokenHash: string) {
    const session = this.sessions.get(tokenHash);
    return session ? { ...session } : null;
  }

  async extendSession(tokenHash: string, expiresAt: Date) {
    const session = this.sessions.get(tokenHash);
    if (session) session.expiresAt = expiresAt;
  }

  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }

  async deleteExpiredSessions(now: Date) {
    for (const [tokenHash, session] of this.sessions) {
      if (session.expiresAt.getTime() <= now.getTime()) this.sessions.delete(tokenHash);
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
