export type SiteUser = { id: number; email: string };
export type SiteUserWithPassword = SiteUser & { passwordHash: string };
export type StoredSession = { user: SiteUser; expiresAt: Date };
export type NewSession = { tokenHash: string; expiresAt: Date };
export type NewSiteUser = { email: string; passwordHash: string; createdAt: Date };

export interface SiteUsersStore {
  findByEmail(email: string): Promise<SiteUserWithPassword | null>;
  findSession(tokenHash: string): Promise<StoredSession | null>;
  registerWithSession(input: NewSiteUser, session: NewSession, replacedHash: string | null): Promise<SiteUser | null>;
  replaceSession(userId: number, session: NewSession, replacedHash: string | null): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
}
