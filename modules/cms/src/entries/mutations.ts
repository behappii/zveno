import { ApiError } from '../../../../packages/module-kit/src/index.ts';
import type { EntryStore } from './store.ts';

export type CmsMutationCommand =
  | { kind: 'create' }
  | { kind: 'translate'; id: number }
  | { kind: 'remove'; id: number }
  | { kind: 'update' | 'publish' | 'unpublish' | 'restore'; id: number; expectedUpdatedAt?: string };

// All reads and writes in work use this transaction-bound store. Existing-row
// commands lock the current row before invoking work, including authorization.
export type CmsMutationTransaction = Omit<EntryStore, 'mutate'> & { readonly db?: unknown };
export interface CmsMutationStore {
  mutate<T>(command: CmsMutationCommand, work: (tx: CmsMutationTransaction) => Promise<T>): Promise<T>;
}

export function validEditToken(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function assertEditToken(value: unknown, previous: Date) {
  if (!validEditToken(value)) {
    throw new ApiError(400, 'validation_failed', 'Нужен корректный токен сохранённой записи.');
  }
  if (value !== previous.toISOString()) {
    throw new ApiError(409, 'edit_conflict',
      'Запись уже изменена в другой вкладке. Ваши правки сохранены в форме. Скопируйте их перед перезагрузкой страницы.');
  }
}
