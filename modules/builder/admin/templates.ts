import type { DocumentSummary } from '../src/store.ts';
import type { CatalogResponse } from './pages.ts';

export function templateChoices(
  { targets, locales, defaultLocale }: Pick<CatalogResponse, 'targets' | 'locales' | 'defaultLocale'>,
  documents: readonly Pick<DocumentSummary, 'kind' | 'key' | 'locale'>[],
) {
  const languages = [defaultLocale, ...locales.filter(code => code !== defaultLocale)];
  return targets.flatMap(target => languages
    .filter(locale => !documents.some(doc => doc.kind === 'template' && doc.key === target.key && doc.locale === locale))
    .map(locale => ({ ...target, locale })));
}
