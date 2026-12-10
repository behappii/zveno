import { StorageNotFound, type Storage } from '../storage/storage.ts';
import type { MediaRecord, MediaStore, MediaVariant } from './store.ts';

// Раньше ключи начинались с `media/`, и адрес на диске выходил `/media/media/…`.
// Теперь ключ — `<год>/<месяц>/<id>/<файл>`; эта функция переносит старые данные.
export const LEGACY_PREFIX = 'media/';

export type RekeyResult = {
  rows: number;
  objects: number;
  copied: number;
  alreadyThere: number;
  deleted: number;
  failed: Array<{ id: number; error: string }>;
  // Старые ключи, которые не удалось удалить после обновления строки.
  leftovers: string[];
};

const strip = (key: string) => (key.startsWith(LEGACY_PREFIX) ? key.slice(LEGACY_PREFIX.length) : key);

async function exists(storage: Storage, key: string): Promise<boolean> {
  try {
    (await storage.get(key)).destroy();
    return true;
  } catch (error) {
    if (error instanceof StorageNotFound) return false;
    throw error;
  }
}

// Копирует source в target. Возвращает 'copied' или 'present' (цель уже есть,
// источник уже удалён предыдущим прерванным запуском).
async function copyObject(storage: Storage, source: string, target: string, contentType: string) {
  let body;
  try {
    body = await storage.get(source);
  } catch (error) {
    if (!(error instanceof StorageNotFound)) throw error;
    if (await exists(storage, target)) return 'present' as const;
    throw new Error(`Файл не найден ни по старому, ни по новому ключу: ${source}`);
  }
  await storage.put(target, body, { contentType });
  return 'copied' as const;
}

export async function rekeyMedia(deps: {
  store: MediaStore;
  storage: Storage;
  dryRun?: boolean;
  log?: (line: string) => void;
}): Promise<RekeyResult> {
  const { store, storage } = deps;
  const log = deps.log ?? (() => {});
  const result: RekeyResult = { rows: 0, objects: 0, copied: 0, alreadyThere: 0, deleted: 0, failed: [], leftovers: [] };
  const records: MediaRecord[] = await store.findByKeyPrefix(LEGACY_PREFIX);
  for (const record of records) {
    const pairs = [
      { from: record.key, to: strip(record.key), contentType: record.mime },
      ...record.variants.map((variant) => ({
        from: variant.key,
        to: strip(variant.key),
        contentType: `image/${variant.format}`,
      })),
    ].filter((pair) => pair.from !== pair.to);
    result.rows += 1;
    result.objects += pairs.length;
    if (deps.dryRun) {
      for (const pair of pairs) log(`#${record.id}: ${pair.from} -> ${pair.to}`);
      continue;
    }
    try {
      for (const pair of pairs) {
        const outcome = await copyObject(storage, pair.from, pair.to, pair.contentType);
        if (outcome === 'copied') result.copied += 1;
        else result.alreadyThere += 1;
      }
      const variants: MediaVariant[] = record.variants.map((variant) => ({ ...variant, key: strip(variant.key) }));
      await store.replaceKeys(record.id, strip(record.key), variants);
    } catch (error) {
      result.failed.push({ id: record.id, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    for (const pair of pairs) {
      try {
        await storage.delete(pair.from);
        result.deleted += 1;
      } catch {
        result.leftovers.push(pair.from);
      }
    }
    log(`#${record.id}: ${record.key} -> ${strip(record.key)}`);
  }
  return result;
}
