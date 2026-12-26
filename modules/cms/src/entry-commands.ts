import { ApiError, MAX_DB_INTEGER } from '../../../packages/module-kit/src/index.ts';
import { upgradeBlocks } from './blocks/registry.ts';
import { assertEditToken, type CmsMutationTransaction } from './entries/mutations.ts';
import type { Actor, EntryCommands } from './entries/service.ts';

type Fields = Record<string, string>;

async function loadRevision(tx: CmsMutationTransaction, id: number, revisionId: number) {
  const revision = await tx.getRevision(id, revisionId);
  if (!revision) throw new ApiError(404, 'not_found', 'Ревизия не найдена.');
  return revision;
}

// Ссылки могут оставаться и в неизвестных версиях блоков или измениться при миграции.
function revisionMediaIds(snapshot: unknown, blocks: unknown) {
  const ids = new Set<number>();
  const pending: unknown[] = [snapshot, blocks];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    for (const [key, inner] of Object.entries(value)) {
      if ((key === 'mediaId' || key === 'imageMediaId') && typeof inner === 'number') ids.add(inner);
      if (inner && typeof inner === 'object') pending.push(inner);
    }
  }
  return [...ids];
}

export function createEditorialCommands(commands: EntryCommands) {
  const {
    store, load, assertOwnDraft, checkSlug, checkData, checkSeo, assertSlugFree,
    ensureUpgradable, validateTerms, audit, nextTimestamp, now, isEditor, invalid,
    locales, blocks: blockRegistry, media, log,
  } = commands;

  return {
    async translate(actor: Actor, id: number, input: { locale: string; slug: string }) {
      return store.mutate({ kind: 'translate', id }, async (tx) => {
        const source = await load(id, tx);
        if (!isEditor(actor) && source.authorId !== actor.id) {
          throw new ApiError(403, 'forbidden', 'Автор может переводить только свои записи.');
        }
        ensureUpgradable(source);
        const fields: Fields = {};
        if (!locales.includes(input.locale)) fields.locale = 'Неизвестный язык.';
        checkSlug(source.type, input.slug, fields);
        if (Object.keys(fields).length) throw invalid(fields);

        const existing = await tx.translationsOf([source.translationGroup]);
        if (existing.some((row) => row.locale === input.locale)) {
          const message = 'Перевод на этот язык уже есть.';
          throw new ApiError(409, 'conflict', message, { locale: message });
        }
        await assertSlugFree(source.type, input.locale, input.slug, undefined, tx);
        const at = now();
        return audit(tx, await tx.insert({
          type: source.type,
          locale: input.locale,
          translationGroup: source.translationGroup,
          slug: input.slug,
          status: 'draft',
          title: source.title,
          data: source.data,
          blocks: source.blocks,
          seo: source.seo,
          authorId: actor.id,
          publishedAt: null,
          createdAt: at,
          updatedAt: at,
        }), actor, 'translate');
      });
    },

    async revisionList(actor: Actor, id: number, query: { page?: number; perPage?: number } = {}) {
      const { page = 1, perPage = 20 } = query;
      if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(perPage)
        || perPage < 1 || perPage > 100 || !Number.isSafeInteger((page - 1) * perPage)) {
        throw invalid({ page: 'Неверная страница.' });
      }
      return store.mutate({ kind: 'history', id }, async (tx) => {
        assertOwnDraft(actor, await load(id, tx));
        return { ...await tx.listRevisions(id, { page, perPage }), page, perPage };
      });
    },
    async revisionGet(actor: Actor, id: number, revisionId: number) {
      return store.mutate({ kind: 'history', id }, async (tx) => {
        assertOwnDraft(actor, await load(id, tx));
        return loadRevision(tx, id, revisionId);
      });
    },
    async restore(actor: Actor, id: number, revisionId: number, expectedUpdatedAt: string) {
      // Проверяем права до обращения к файлам. На время чтения хранилища
      // освобождаем транзакцию и блокировки.
      const { snapshot } = await store.mutate({ kind: 'history', id }, async (tx) => {
        const entry = await load(id, tx);
        assertOwnDraft(actor, entry);
        assertEditToken(expectedUpdatedAt, entry.updatedAt);
        return loadRevision(tx, id, revisionId);
      });
      const fields: Fields = {};
      const blocks = upgradeBlocks(blockRegistry, snapshot.blocks, { entryId: id, log });
      const ids = revisionMediaIds(snapshot, blocks);
      if (ids.some((id) => !Number.isInteger(id) || id < 1 || id > MAX_DB_INTEGER)) {
        throw new ApiError(422, 'validation_failed', 'Невозможно восстановить версию.', {
          media: 'Некорректный идентификатор файла в версии.',
        });
      }
      const existing = await media.exists(ids, { verifyFiles: true });
      const seo = await checkSeo(snapshot.seo, fields);

      return store.mutate({ kind: 'restore', id, expectedUpdatedAt }, async (tx) => {
        // Пока читались файлы, запись могли опубликовать, изменить или удалить.
        const entry = await load(id, tx);
        assertOwnDraft(actor, entry);
        assertEditToken(expectedUpdatedAt, entry.updatedAt);
        await loadRevision(tx, id, revisionId);
        if (ids.some((id) => !existing.has(id))) {
          throw new ApiError(422, 'validation_failed', 'Файл не найден в медиатеке.', {
            media: 'Невозможно восстановить отсутствующий файл.',
          });
        }
        checkSlug(entry.type, snapshot.slug, fields);
        const data = checkData(entry.type, snapshot.data, fields);
        if (Object.keys(fields).length) throw invalid(fields);
        await assertSlugFree(entry.type, entry.locale, snapshot.slug, id, tx);
        const restoredTermIds = await validateTerms(tx, entry, snapshot.termIds);
        const patch = { title: snapshot.title, slug: snapshot.slug, data, blocks, seo };
        const restored = await tx.update(id, patch, nextTimestamp(entry));
        return audit(tx, restored, actor, 'restore', restoredTermIds);
      });
    },
  };
}
