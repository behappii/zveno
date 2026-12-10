export type RedirectRecord = { fromPath: string; toPath: string; code: number; entryId: number };
export type ResolvedRedirect = { location: string; code: 301 };

export interface RedirectStore {
  findRedirect(path: string): Promise<RedirectRecord | null>;
  // Called under the common URL namespace lock, inside the publication transaction.
  syncRedirects(entryId: number, previousPath: string | null, finalPath: string): Promise<void>;
}
