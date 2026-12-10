import type { terms } from '../schema.ts';
import type { TermFields, TermScope } from './types.ts';

export type Term = typeof terms.$inferSelect;
export interface TermTransaction {
  list(scope: TermScope): Promise<Term[]>;
  find(id: number, lock?: boolean): Promise<Term | null>;
  insert(term: Omit<Term, 'id'>): Promise<Term>;
  update(id: number, patch: Partial<TermFields>): Promise<Term>;
  remove(id: number): Promise<void>;
  inUse(id: number): Promise<boolean>;
}
export interface TermStore {
  find(id: number): Promise<Term | null>;
  list(scope: TermScope): Promise<Term[]>;
  mutate<T>(scope: TermScope | { id: number }, deleting: boolean, work: (tx: TermTransaction) => Promise<T>): Promise<T>;
}
