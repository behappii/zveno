import type { EntryViewReader } from './store.ts';
import type { TaxonomyDefinition } from '../taxonomies/types.ts';
import { isDeepStrictEqual } from 'node:util';
import { snapshotOf, seoSchema, type RevisionAction, type SeoFields } from '../revisions/types.ts';
import { randomUUID } from 'node:crypto';
import {
  ApiError,
  roleAtLeast,
  type AuthUser,
} from '@zveno/module-kit';
import type { MediaServices } from '@zveno/module-kit';
import { collectImageRefs, isMediaId, storedMediaIds } from '../blocks/images.ts';
import { canonicalJson, upgradeBlocks, type BlockRegistry } from '../blocks/registry.ts';
import { schemaForType } from '../content-types.ts';
import { isReservedPageSlug, publicPath, slugPattern } from '../paths.ts';
import type { ContentTypeDefinition } from '../types.ts';
import type {
  Block,
  EntryListQuery,
  EntryPatch,
  EntryRecord,
  EntryStatus,
  EntryStore,
} from './store.ts';

import { assertEditToken, type CmsMutationTransaction } from './mutations.ts';

export type Actor = Pick<AuthUser, 'id' | 'role'>;

export type TranslationRef = { id: number; locale: string; slug: string; status: EntryStatus };

export type EntryView = EntryRecord & { publicPath: string; translations: TranslationRef[]; hasUnpublishedChanges: boolean };

export type EntryListItem = Omit<EntryRecord, 'blocks'> & {
  translations: Array<{ id: number; locale: string; status: EntryStatus }>;
};

export type CreateInput = {
  type: string;
  locale: string;
  title: string;
  slug: string;
  data: Record<string, unknown>;
  blocks?: unknown;
  seo?: SeoFields;
  termIds?: number[];
};

export type UpdateInput = {
  title?: string;
  slug?: string;
  data?: Record<string, unknown>;
  blocks?: unknown;
  seo?: SeoFields;
  termIds?: number[];
};

export type EntryService = ReturnType<typeof createEntryService>;

type Fields = Record<string, string>;

function invalid(fields: Fields): ApiError {
  return new ApiError(400, 'validation_failed', 'Проверьте заполнение полей.', fields);
}

function conflict(field: string, message: string): ApiError {
  return new ApiError(409, 'conflict', message, { [field]: message });
}

type EntryDependencies = {
  store: EntryStore;
  onPublicationChange?: () => void;
  types: readonly ContentTypeDefinition[];
  taxonomies?: readonly TaxonomyDefinition[];
  preserveAdvancedSeo?: boolean;
  blocks: BlockRegistry;
  media: Pick<MediaServices, 'exists'>;
  log?: { error(obj: object, msg: string): void };
  locales: readonly string[];
  defaultLocale: string;
  now?: () => Date;
};

export function createEntryOperations(deps: EntryDependencies) {
  const { store, taxonomies = [] } = deps;
  const types = deps.types.map(({ name }) => name);
  const now = deps.now ?? (() => new Date());
  const isEditor = (actor: Actor) => roleAtLeast(actor.role, 'editor');

  function checkSlug(type: string, slug: string, fields: Fields) {
    if (!slugPattern.test(slug)) {
      fields.slug = 'Адрес: строчные латинские буквы, цифры и дефисы между словами.';
    } else if (type === 'page' && isReservedPageSlug(slug, deps.locales)) {
      fields.slug = 'Этот адрес занят разделом сайта. Выберите другой.';
    }
  }

  function checkData(type: string, data: Record<string, unknown>, fields: Fields) {
    const definition = deps.types.find((candidate) => candidate.name === type);
    if (!definition) {
      fields.type = 'Неизвестный тип записи.';
      return data;
    }
    const result = schemaForType(definition).safeParse(data);
    if (result.success) return result.data as Record<string, unknown>;
    for (const issue of result.error.issues) {
      const key = issue.path.length ? `data.${issue.path.join('.')}` : 'data';
      if (!(key in fields)) fields[key] = issue.message;
    }
    return data;
  }

  async function checkDataMedia(type: string, data: Record<string, unknown>, fields: Fields, transaction: unknown, previous?: Record<string, unknown>) {
    if (Object.keys(fields).length) return;
    const refs = new Map<string, number>();
    for (const key of ['imageMediaId', 'mediaId']) {
      const id = data[key];
      if (typeof id !== 'number') continue;
      if (previous?.[key] === id && !(type === 'post' && key === 'imageMediaId')) continue;
      if (!isMediaId(id)) fields[`data.${key}`] = 'Недопустимый номер файла.';
      else refs.set(key, id);
    }
    if (!refs.size) return;
    const found = await deps.media.exists([...refs.values()], { transaction });
    for (const [key, id] of refs) {
      if (!found.has(id)) fields[`data.${key}`] = type === 'post' && key === 'imageMediaId'
        ? 'Обложка не найдена в медиатеке.' : 'Файл не найден в медиатеке.';
    }
  }

  // existing — блоки записи до правки: их неизменённые копии принимаются как есть,
  // иначе старое содержимое, не проходящее новые схемы, нельзя было бы сохранить.
  async function checkBlocks(input: unknown, fields: Fields, transaction: unknown, existing: readonly Block[] = []): Promise<Block[]> {
    const unchanged: unknown[] = [...existing];
    for (const block of existing) {
      try {
        unchanged.push(deps.blocks.upgrade(block).block);
      } catch {
        // Блок, который не обновляется, остаётся в списке в исходном виде.
      }
    }
    const { blocks, errors, skipped } = deps.blocks.validate(input, { unchanged });
    Object.assign(fields, errors);
    // При ошибках проверки номера блоков в ответе сдвинуты; файлы проверяем у цельного списка.
    if (Object.keys(errors).length) return blocks;
    const refs = collectImageRefs(blocks, deps.blocks)
      .filter((ref) => !skipped.has(Number(ref.path.split('.')[1])));
    // Каждую исходную копию разрешаем сохранить один раз. Дубликат или
    // результат миграции нужно проверить, даже если версия блока неизвестна.
    const previous = new Map<string, number>();
    for (const block of existing) {
      const key = canonicalJson(block);
      previous.set(key, (previous.get(key) ?? 0) + 1);
    }
    const ids = new Set(refs.map(ref => ref.mediaId));
    for (const block of blocks) {
      if (previous.size) {
        const key = canonicalJson(block);
        const count = previous.get(key) ?? 0;
        if (count) {
          previous.set(key, count - 1);
          continue;
        }
      }
      for (const id of storedMediaIds(block)) {
        if (!isMediaId(id)) {
          fields.blocks = 'Недопустимый номер файла в блоке.';
          return blocks;
        }
        ids.add(id);
      }
    }
    if (ids.size) {
      const found = await deps.media.exists([...ids], { transaction });
      for (const ref of refs) {
        if (!found.has(ref.mediaId) && !(ref.path in fields)) {
          fields[ref.path] = 'Файл не найден в медиатеке.';
        }
      }
      if (!Object.keys(fields).length && [...ids].some(id => !found.has(id))) fields.blocks = 'Файл не найден в медиатеке.';
    }
    return blocks;
  }

  async function load(id: number, reader: Pick<EntryViewReader, 'findById'> = store): Promise<EntryRecord> {
    const entry = await reader.findById(id);
    if (!entry || !types.includes(entry.type) || !deps.locales.includes(entry.locale)) {
      throw new ApiError(404, 'not_found', 'Запись не найдена.');
    }
    return entry;
  }

  async function view(entry: EntryRecord, reader: EntryViewReader): Promise<EntryView> {
    const termIds = await reader.termIds(entry.id);
    const translations = await reader.translationsOf([entry.translationGroup]);
    const blocks = upgradeBlocks(deps.blocks, entry.blocks, { log: deps.log });
    const published = entry.publishedRevisionId === null ? null : await reader.getRevision(entry.id, entry.publishedRevisionId);
    return {
      ...entry,
      blocks,
      termIds,
      hasUnpublishedChanges: !published || !isDeepStrictEqual(snapshotOf(entry, termIds), published.snapshot),
      publicPath: publicPath(published ? { ...entry, slug: published.snapshot.slug } : entry, deps.defaultLocale, deps.types),
      translations: translations.filter(({ locale }) => deps.locales.includes(locale)).map(({ id, locale, slug, status }) => ({ id, locale, slug, status })),
    };
  }

  // Сломанная миграция должна остановить запрос до любой записи в базу.
  function ensureUpgradable(entry: EntryRecord) {
    upgradeBlocks(deps.blocks, entry.blocks, { log: deps.log });
  }

  function assertOwnDraft(actor: Actor, entry: EntryRecord) {
    if (isEditor(actor)) return;
    if (entry.authorId !== actor.id || entry.status !== 'draft') {
      throw new ApiError(403, 'forbidden', 'Автор может менять и удалять только свои черновики.');
    }
  }

  async function assertSlugFree(type: string, locale: string, slug: string, exceptId?: number, reader: CmsMutationTransaction = store) {
    const existing = await reader.findBySlug(type, locale, slug);
    const reserved = await reader.findRedirect(publicPath({ type, locale, slug }, deps.defaultLocale, deps.types));
    if ((existing && existing.id !== exceptId) || (reserved && reserved.entryId !== exceptId)) {
      throw conflict('slug', 'Этот адрес уже занят другой записью того же типа и языка.');
    }
  }

  async function validateTerms(tx: CmsMutationTransaction, entry: Pick<EntryRecord, 'type' | 'locale'>, ids: number[]) {
    const normalized = [...new Set(ids)].sort((a, b) => a - b);
    if (!normalized.length) return normalized;
    const found = await tx.findTerms(normalized);
    if (found.length !== normalized.length || found.some((term) => term.locale !== entry.locale ||
      !taxonomies.some((taxonomy) => taxonomy.name === term.taxonomy && taxonomy.contentTypes.includes(entry.type)))) {
      const message = 'Термины должны существовать и подходить по языку и типу записи.';
      throw new ApiError(422, 'invalid_terms', message, { termIds: message });
    }
    return normalized;
  }

  async function audit(tx: CmsMutationTransaction, entry: EntryRecord, actor: Actor, action: RevisionAction, replacement?: number[]) {
    if (replacement !== undefined) await tx.replaceTerms(entry.id, replacement);
    const termIds = replacement ?? await tx.termIds(entry.id);
    if (action === 'publish') {
      if (taxonomies.length) await validateTerms(tx, entry, termIds);
      await assertSlugFree(entry.type, entry.locale, entry.slug, entry.id, tx);
      await tx.syncRedirects(entry.id,
        entry.publishedSlug === null ? null : publicPath({ ...entry, slug: entry.publishedSlug }, deps.defaultLocale, deps.types),
        publicPath(entry, deps.defaultLocale, deps.types));
    }
    const revision = await tx.insertRevision({ entryId: entry.id, version: entry.version, snapshot: snapshotOf(entry, termIds), authorId: actor.id, action, createdAt: entry.updatedAt });
    if (action === 'publish') entry = await tx.setPublishedRevision(entry.id, revision.id);
    if (action === 'unpublish') entry = await tx.setPublishedRevision(entry.id, null);
    return view(entry, tx);
  }
  async function checkSeo(input: unknown, fields: Fields, transaction?: unknown): Promise<SeoFields> {
    const result = seoSchema.safeParse(input ?? { noindex: false });
    if (!result.success) { for (const issue of result.error.issues) fields[issue.path.length ? `seo.${issue.path.join('.')}` : 'seo'] = issue.message; return { noindex: false }; }
    if (result.data.imageMediaId && !(await deps.media.exists([result.data.imageMediaId], { transaction })).has(result.data.imageMediaId)) fields['seo.imageMediaId'] = 'Файл не найден в медиатеке.';
    return result.data;
  }
  const loadInTransaction = load;
  const assertSlugFreeInTransaction = assertSlugFree;
  const nextTimestamp = (entry: EntryRecord) => new Date(Math.max(now().getTime(), entry.updatedAt.getTime() + 1));
  function assertPublisher(actor: Actor) {
    if (!isEditor(actor)) throw new ApiError(403, 'forbidden', 'Недостаточно прав для публикации записи.');
  }

  const service = {
    async list(query: EntryListQuery) {
      const { items, total } = await store.list({ ...query, types, locales: deps.locales });
      const translations = await store.translationsOf(items.map((item) => item.translationGroup));
      return {
        items: items.map(({ blocks: _blocks, ...item }): EntryListItem => ({
          ...item,
          translations: translations
            .filter((row) => row.translationGroup === item.translationGroup && deps.locales.includes(row.locale))
            .map(({ id, locale, status }) => ({ id, locale, status })),
        })),
        total,
        page: query.page,
        perPage: query.perPage,
      };
    },

    async get(id: number) {
      return store.readView(async (reader) => view(await load(id, reader), reader));
    },

    async create(actor: Actor, input: CreateInput) {
      return store.mutate({ kind: 'create' }, async (store) => {
        const assertSlugFree = (type: string, locale: string, slug: string, exceptId?: number) =>
          assertSlugFreeInTransaction(type, locale, slug, exceptId, store);
        const fields: Fields = {};
        if (!deps.locales.includes(input.locale)) fields.locale = 'Неизвестный язык.';
        const data = checkData(input.type, input.data, fields);
        await checkDataMedia(input.type, data, fields, store.db);
        checkSlug(input.type, input.slug, fields);
        const blocks = input.blocks === undefined ? [] : await checkBlocks(input.blocks, fields, store.db);
        const seo = await checkSeo(input.seo, fields, store.db);
        if (Object.keys(fields).length) throw invalid(fields);

        const ids = input.termIds === undefined ? undefined : await validateTerms(store, input, input.termIds);
        await assertSlugFree(input.type, input.locale, input.slug);
        const at = now();
        return audit(store, await store.insert({
          type: input.type,
          locale: input.locale,
          translationGroup: randomUUID(),
          slug: input.slug,
          status: 'draft',
          title: input.title,
          data,
          blocks,
          seo,
          authorId: actor.id,
          publishedAt: null,
          createdAt: at,
          updatedAt: at,
        }), actor, 'create', ids);
      });
    },

    async update(actor: Actor, id: number, input: UpdateInput & { expectedUpdatedAt: string }) {
      return store.mutate({ kind: 'update', id, expectedUpdatedAt: input.expectedUpdatedAt }, async (store) => {
        const load = (id: number) => loadInTransaction(id, store);
        const assertSlugFree = (type: string, locale: string, slug: string, exceptId?: number) =>
          assertSlugFreeInTransaction(type, locale, slug, exceptId, store);
        const entry = await load(id);
        assertOwnDraft(actor, entry);
        assertEditToken(input.expectedUpdatedAt, entry.updatedAt);
        if (input.blocks === undefined) ensureUpgradable(entry);

        const fields: Fields = {};
        const patch: EntryPatch = {};
        if (input.seo !== undefined) {
          const seo = deps.preserveAdvancedSeo
            ? { ...input.seo, noindex: entry.seo.noindex, imageMediaId: entry.seo.imageMediaId }
            : input.seo;
          patch.seo = await checkSeo(seo, fields, store.db);
        }
        if (input.title !== undefined) patch.title = input.title;
        if (input.slug !== undefined) {
          checkSlug(entry.type, input.slug, fields);
          patch.slug = input.slug;
        }
        if (input.data !== undefined) {
          patch.data = checkData(entry.type, input.data, fields);
          await checkDataMedia(entry.type, patch.data, fields, store.db, entry.data);
        }
        if (input.blocks !== undefined) patch.blocks = await checkBlocks(input.blocks, fields, store.db, entry.blocks);
        if (Object.keys(fields).length) throw invalid(fields);

        if (patch.slug !== undefined && patch.slug !== entry.slug) {
          await assertSlugFree(entry.type, entry.locale, patch.slug, entry.id);
        }
        const ids = input.termIds === undefined ? undefined : await validateTerms(store, entry, input.termIds);
        return audit(store, await store.update(id, patch, nextTimestamp(entry)), actor, 'update', ids);
      });
    },

    async publish(actor: Actor, id: number, input: { expectedUpdatedAt: string }) {
      const result = await store.mutate({ kind: 'publish', id, expectedUpdatedAt: input.expectedUpdatedAt }, async (store) => {
        const load = (id: number) => loadInTransaction(id, store);
        const entry = await load(id);
        assertPublisher(actor);
        assertEditToken(input.expectedUpdatedAt, entry.updatedAt);
        ensureUpgradable(entry);
        const fields: Fields = {};
        await checkSeo(entry.seo, fields, store.db);
        await checkDataMedia(entry.type, entry.data, fields, store.db);
        if (Object.keys(fields).length) throw invalid(fields);
        const at = nextTimestamp(entry);
        return audit(store, await store.update(id, {
          status: 'published',
          publishedAt: entry.publishedAt ?? at,
        }, at), actor, 'publish');
      });
      deps.onPublicationChange?.();
      return result;
    },

    async unpublish(actor: Actor, id: number, input: { expectedUpdatedAt: string }) {
      const result = await store.mutate({ kind: 'unpublish', id, expectedUpdatedAt: input.expectedUpdatedAt }, async (store) => {
        const load = (id: number) => loadInTransaction(id, store);
        const entry = await load(id);
        assertPublisher(actor);
        assertEditToken(input.expectedUpdatedAt, entry.updatedAt);
        ensureUpgradable(entry);
        return audit(store, await store.update(id, { status: 'draft' }, nextTimestamp(entry)), actor, 'unpublish');
      });
      deps.onPublicationChange?.();
      return result;
    },

    async remove(actor: Actor, id: number) {
      await store.mutate({ kind: 'remove', id }, async (store) => {
        const load = (id: number) => loadInTransaction(id, store);
        const entry = await load(id);
        assertOwnDraft(actor, entry);
        await store.remove(id);
      });
      deps.onPublicationChange?.();
    },
  };
  return {
    service,
    commands: {
      store, load, assertOwnDraft, checkSlug, checkData, checkSeo, assertSlugFree,
      ensureUpgradable, validateTerms, audit, nextTimestamp, now, isEditor, invalid,
      locales: deps.locales, blocks: deps.blocks, media: deps.media, log: deps.log,
    },
  };
}

export function createEntryService(deps: EntryDependencies) {
  return createEntryOperations(deps).service;
}

export type EntryCommands = ReturnType<typeof createEntryOperations>['commands'];
