import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  ApiError,
  type AuthUser,
  type MediaServices,
  type MediaUsage,
  type ResolvedMedia,
} from '../../../module-kit/src/index.ts';
import { StorageNotFound, type Storage } from '../storage/storage.ts';
import { processImage } from './process.ts';
import type { MediaListQuery, MediaRecord, MediaStore, MediaVariant } from './store.ts';

export type Actor = Pick<AuthUser, 'id' | 'permissions'>;

export type MediaView = MediaRecord & {
  url: string;
  variants: Array<MediaVariant & { url: string }>;
  usage?: MediaUsage[];
};

export const ALT_MAX_LENGTH = 500;

// Имя файла приходит от клиента: управляющие и bidi-символы убираются,
// чтобы они не попали ни в список, ни в ответ.
export function cleanFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\p{Cc}\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu, '')
    .trim();
  return Array.from(cleaned).slice(0, 255).join('').trim() || 'файл';
}

const notFound = () => new ApiError(404, 'not_found', 'Файл не найден.');

export function createMediaService(deps: {
  store: MediaStore;
  storage: Storage;
  locales: readonly string[];
  usage: (mediaId: number, permissions?: readonly string[], transaction?: unknown) => Promise<MediaUsage[]>;
  now?: () => Date;
  invalidateHtmlCache?: () => void;
}) {
  const { store, storage, locales } = deps;
  const now = deps.now ?? (() => new Date());

  const view = (record: MediaRecord, usage?: MediaUsage[]): MediaView => ({
    ...record,
    url: storage.publicUrl(record.key),
    variants: record.variants.map((variant) => ({ ...variant, url: storage.publicUrl(variant.key) })),
    ...(usage ? { usage } : {}),
  });

  const variantPreview = ({ format, width, key }: MediaVariant) => ({
    format,
    width,
    url: storage.publicUrl(key),
  });

  const allKeys = (record: MediaRecord) => [record.key, ...record.variants.map((variant) => variant.key)];

  async function deleteKeys(keys: readonly string[]) {
    await Promise.allSettled(keys.map((key) => storage.delete(key)));
  }

  async function load(id: number) {
    const record = await store.findById(id);
    if (!record) throw notFound();
    return record;
  }

  async function upload(actor: Actor, file: { name: string; buffer: Buffer }) {
    const processed = await processImage(file.buffer);
    const at = now();
    const folder = `${at.getUTCFullYear()}/${String(at.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}`;
    const key = `${folder}/original.${processed.ext}`;
    const written: string[] = [];
    try {
      await storage.put(key, Readable.from(processed.original), { contentType: processed.mime });
      written.push(key);
      const variants: MediaVariant[] = [];
      for (const variant of processed.variants) {
        const variantKey = `${folder}/w${variant.width}.${variant.format}`;
        await storage.put(variantKey, Readable.from(variant.buffer), { contentType: `image/${variant.format}` });
        written.push(variantKey);
        variants.push({
          format: variant.format,
          width: variant.width,
          height: variant.height,
          key: variantKey,
          size: variant.buffer.length,
        });
      }
      const record = await store.insert({
        key,
        originalName: cleanFileName(file.name),
        mime: processed.mime,
        size: processed.original.length,
        width: processed.width,
        height: processed.height,
        alt: {},
        variants,
        uploadedBy: actor.id,
      });
      return view(record);
    } catch (error) {
      await deleteKeys(written.length ? written : [key]);
      throw error;
    }
  }

  async function list(query: MediaListQuery) {
    const { items, total } = await store.list(query);
    return { items: items.map((item) => view(item)), total, page: query.page, perPage: query.perPage, locales };
  }

  async function previews(ids: readonly number[]) {
    const records = await store.findMany([...new Set(ids)]);
    const items = records.map((record) => ({
      id: record.id,
      url: storage.publicUrl(record.key),
      originalName: record.originalName,
      alt: record.alt,
      variants: record.variants.map(variantPreview),
    }));
    return { items };
  }

  async function get(id: number, actor?: Actor) {
    const record = await load(id);
    return view(record, await deps.usage(id, actor?.permissions));
  }

  async function updateAlt(actor: Actor, id: number, input: Record<string, string>) {
    const record = await load(id);
    if (!actor.permissions.includes('media.edit') && record.uploadedBy !== actor.id) {
      throw new ApiError(403, 'forbidden', 'Недостаточно прав для этого действия.');
    }
    const fields: Record<string, string> = {};
    const alt: Record<string, string> = {};
    for (const locale of Object.keys(input)) {
      const raw = input[locale]!;
      if (!locales.includes(locale)) {
        fields[`alt.${locale}`] = 'Такой язык не настроен на сайте.';
        continue;
      }
      const value = raw.trim();
      if (value.length > ALT_MAX_LENGTH) {
        fields[`alt.${locale}`] = `Не больше ${ALT_MAX_LENGTH} символов.`;
        continue;
      }
      if (value) alt[locale] = value;
    }
    if (Object.keys(fields).length) {
      throw new ApiError(400, 'validation_failed', 'Проверьте заполнение полей.', fields);
    }
    const updated = await store.updateAlt(id, alt);
    if (!updated) throw notFound();
    deps.invalidateHtmlCache?.();
    return view(updated);
  }

  async function assertUnused(id: number, actor?: Actor, transaction?: unknown) {
    const usage = await deps.usage(id, actor?.permissions, transaction);
    if (usage.length) {
      throw new ApiError(
        409,
        'conflict',
        'Файл используется. Уберите его оттуда, где он используется, и повторите.',
        undefined,
        { usage },
      );
    }
  }

  async function remove(id: number, actor?: Actor) {
    const record = store.reserveRemoval
      ? await store.reserveRemoval(id, (tx) => assertUnused(id, actor, tx))
      : await load(id);
    if (!record) throw notFound();
    if (!store.reserveRemoval) await assertUnused(id, actor);
    // Keep the reservation and keys after a partial failure. Deletes are
    // idempotent and can be retried without holding a DB connection for I/O.
    deps.invalidateHtmlCache?.();
    for (const key of allKeys(record)) await storage.delete(key);
    await store.remove(id);
  }

  const services: MediaServices = {
    async resolve(ids) {
      const result = new Map<number, ResolvedMedia>();
      for (const record of await store.findMany([...new Set(ids)])) {
        result.set(record.id, {
          id: record.id,
          url: storage.publicUrl(record.key),
          width: record.width,
          height: record.height,
          mime: record.mime,
          alt: record.alt,
          variants: record.variants.map(variantPreview),
        });
      }
      return result;
    },
    async exists(ids, options) {
      if (options?.verifyFiles && options.transaction !== undefined) {
        throw new Error('Physical file verification must run outside a transaction.');
      }
      const unique = [...new Set(ids)];
      if (!options?.verifyFiles && store.existingIds) return store.existingIds(unique, options?.transaction);
      const records = await store.findMany(unique);
      if (!options?.verifyFiles) return new Set(records.map((record) => record.id));
      const found = new Set<number>();
      for (const record of records) {
        try {
          // Consume the stream so missing or unreadable physical objects are
          // detected too; destroy/close is handled by the async iterator.
          for (const key of allKeys(record)) {
            for await (const chunk of await storage.get(key)) { void chunk; }
          }
          found.add(record.id);
        } catch (error) {
          if (!(error instanceof StorageNotFound)) throw error;
        }
      }
      return found;
    },
  };

  return { upload, list, previews, get, updateAlt, remove, services };
}

export type MediaService = ReturnType<typeof createMediaService>;
