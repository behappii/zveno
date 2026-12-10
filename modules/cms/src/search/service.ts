import type { SearchQuery, SearchStore } from './types.ts';

export class SearchValidationError extends Error {
  readonly field: 'q' | 'page';
  constructor(field: 'q' | 'page', message: string) { super(message); this.field = field; }
}

export function validateSearchQuery(query: SearchQuery, locales: readonly string[]): SearchQuery {
  if (!locales.includes(query.locale)) throw new Error('Unsupported search locale');
  if (typeof query.q !== 'string' || query.q.includes('\0') || Array.from(query.q.trim()).length > 200)
    throw new SearchValidationError('q', 'Введите не более 200 символов без нулевого символа.');
  if (query.perPage !== 20 || !Number.isSafeInteger(query.page) || query.page < 1 || !Number.isSafeInteger((query.page - 1) * 20))
    throw new SearchValidationError('page', 'Укажите целый положительный номер страницы.');
  return { ...query, q: query.q.trim() };
}

export function createSearchService({ store, locales }: { store: SearchStore; locales: readonly string[] }) {
  return { async search(query: SearchQuery) {
    const checked = validateSearchQuery(query, locales);
    return checked.q ? store.search(checked) : { items: [], total: 0 };
  } };
}
