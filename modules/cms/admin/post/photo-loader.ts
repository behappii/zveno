import type { MediaItem } from '../../../../packages/admin/src/kit/index.ts';
import { MAX_DB_INTEGER } from '../../../../packages/module-kit/src/index.ts';

export type PhotoPreview = Pick<MediaItem, 'id' | 'url' | 'originalName' | 'alt' | 'variants'>;

const maxPreviewIds = 100;

// Синхронно созданные NodeView делят один запрос. После ответа редактор
// не держит в кеше старые alt и ссылки на удалённые файлы.
export function createPhotoLoader(request: (ids: readonly number[]) => Promise<{ items: PhotoPreview[] }>) {
  const pending = new Map<number, Promise<PhotoPreview | undefined>>();
  let batch: ReturnType<typeof openBatch> | undefined;

  function openBatch() {
    const ids: number[] = [];
    const files = Promise.resolve().then(async () => {
      if (batch?.ids === ids) batch = undefined;
      const { items } = await request(ids);
      return new Map(items.map(item => [item.id, item]));
    });
    return { ids, files };
  }

  return (id: number) => {
    if (!Number.isSafeInteger(id) || id < 1 || id > MAX_DB_INTEGER) return Promise.resolve(undefined);
    const existing = pending.get(id);
    if (existing) return existing;
    if (!batch || batch.ids.length === maxPreviewIds) batch = openBatch();
    batch.ids.push(id);
    const result = batch.files.then(files => files.get(id), () => undefined).finally(() => pending.delete(id));
    pending.set(id, result);
    return result;
  };
}
