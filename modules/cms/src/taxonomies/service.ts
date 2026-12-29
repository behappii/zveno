import { randomUUID } from 'node:crypto';
import { ApiError } from '@zveno/module-kit';
import { taxonomies as defaultTaxonomies } from '../content-types.ts';
import type { TermStore, TermTransaction } from './store.ts';
import type { TaxonomyDefinition, TermFields, TermScope } from './types.ts';

const invalid = (message: string) => new ApiError(422, 'invalid_term', message);
const conflict = (message: string) => new ApiError(409, 'term_conflict', message);

export function createTermService(
  store: TermStore, locales: readonly string[], taxonomies: readonly TaxonomyDefinition[] = defaultTaxonomies,
) {
  function configured(scope: TermScope) {
    return locales.includes(scope.locale) && taxonomies.find(({ name }) => name === scope.taxonomy);
  }
  function definition(scope: TermScope) {
    const taxonomy = configured(scope);
    if (!taxonomy) throw invalid('Неизвестная таксономия или язык.');
    return taxonomy;
  }
  async function load(tx: Pick<TermTransaction, 'find'>, id: number, lock = false) {
    const term = await tx.find(id, lock);
    if (!term || !configured(term)) throw new ApiError(404, 'not_found', 'Термин не найден.');
    return term;
  }
  async function checkParent(tx: TermTransaction, scope: TermScope, parentId?: number | null, id?: number) {
    const taxonomy = definition(scope);
    if (parentId == null) return;
    if (!taxonomy.hierarchical) throw invalid('У этой таксономии нет родительских терминов.');
    const seen = new Set(id === undefined ? [] : [id]);
    let next: number | null = parentId;
    while (next !== null) {
      if (seen.has(next)) throw conflict('Связь создаёт цикл терминов.');
      seen.add(next);
      const parent = await tx.find(next);
      if (!parent || parent.taxonomy !== scope.taxonomy || parent.locale !== scope.locale) {
        throw invalid('Родитель должен быть в той же таксономии и на том же языке.');
      }
      next = parent.parentId;
    }
  }
  return {
    find(id: number) { return load(store, id); },
    list(scope: TermScope) {
      definition(scope);
      return store.list(scope);
    },
    create(input: TermScope & TermFields) {
      definition(input);
      return store.mutate(input, false, async (tx) => {
        await checkParent(tx, input, input.parentId);
        return tx.insert({ ...input, parentId: input.parentId ?? null, translationGroup: randomUUID() });
      });
    },
    update(id: number, patch: Partial<TermFields>) {
      return store.mutate({ id }, false, async (tx) => {
        const term = await load(tx, id);
        await checkParent(tx, term, patch.parentId, id);
        return Object.keys(patch).length ? tx.update(id, patch) : term;
      });
    },
    remove(id: number) {
      return store.mutate({ id }, true, async (tx) => {
        await load(tx, id);
        if (await tx.inUse(id)) throw conflict('Термин используется в записи.');
        await tx.remove(id);
      });
    },
    async translate(id: number, input: TermFields & { locale: string }) {
      // Таксономия неизменна. Под блокировкой целевого языка повторно читаем
      // оригинал и защищаем его от удаления до вставки перевода.
      const source = await load(store, id);
      const scope = { taxonomy: source.taxonomy, locale: input.locale };
      definition(scope);
      return store.mutate(scope, false, async (tx) => {
        const current = await load(tx, id, true);
        await checkParent(tx, scope, input.parentId);
        return tx.insert({ ...input, ...scope, parentId: input.parentId ?? null, translationGroup: current.translationGroup });
      });
    },
  };
}
