import { MAX_DB_INTEGER } from '@zveno/module-kit';

export * from '@zveno/block-kit/images';

export function isMediaId(id: number) {
  return Number.isInteger(id) && id > 0 && id <= MAX_DB_INTEGER;
}

// Ссылки могут оставаться и в неизвестных версиях блоков или измениться при миграции.
export function storedMediaIds(...pending: unknown[]) {
  const ids = new Set<number>();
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
