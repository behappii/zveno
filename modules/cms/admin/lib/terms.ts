import { ApiFailure, api } from '../../../../packages/admin/src/kit/index.ts';
import type { TermInfo } from './types.ts';

export const termsPath = '/admin/cms/terms';
export const termsApi = '/api/cms/terms';

export function taxonomyLabel(name: string) {
  return name === 'category' ? 'Категории' : name === 'tag' ? 'Теги' : name;
}

export function scopeQuery(taxonomy: string, locale: string) {
  return new URLSearchParams({ taxonomy, locale }).toString();
}

export function listTerms(taxonomy: string, locale: string) {
  return api.get<{ items: TermInfo[] }>(`${termsApi}?${scopeQuery(taxonomy, locale)}`).then(({ items }) => items);
}

export function termError(error: unknown) {
  return error instanceof ApiFailure ? error.message : 'Не удалось выполнить действие. Повторите попытку.';
}

export function byParent(items: readonly TermInfo[]) {
  const children = new Map<number | null, TermInfo[]>();
  for (const term of items) {
    const siblings = children.get(term.parentId);
    if (siblings) siblings.push(term);
    else children.set(term.parentId, [term]);
  }
  return children;
}
