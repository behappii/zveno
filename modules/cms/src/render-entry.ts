import type { MediaServices } from '../../../packages/module-kit/src/index.ts';
import { collectMediaIds, resolveImages, toImageData } from './blocks/images.ts';
import { upgradeBlocks, type BlockRegistry, type StoredBlock } from './blocks/registry.ts';

export async function prepareEntryForRender<T extends { id?: number; blocks: unknown; type?: string; data?: Record<string, unknown> }>(
  entry: T,
  deps: {
    blocks: BlockRegistry;
    media: Pick<MediaServices, 'resolve'>;
    locale: string;
    log?: { error(obj: object, msg: string): void };
  },
): Promise<T> {
  const stored = Array.isArray(entry.blocks) ? (entry.blocks as StoredBlock[]) : [];
  const upgraded = upgradeBlocks(deps.blocks, stored, { entryId: entry.id, log: deps.log });
  const ids = collectMediaIds(upgraded, deps.blocks);
  const coverId = entry.type === 'post' ? entry.data?.imageMediaId : undefined;
  if (typeof coverId === 'number' && !ids.includes(coverId)) ids.push(coverId);
  const media = ids.length ? await deps.media.resolve(ids) : new Map();
  const result = { ...entry, blocks: resolveImages(upgraded, deps.blocks, media, deps.locale) };
  if (typeof coverId === 'number') {
    const file = media.get(coverId);
    if (file) result.data = { ...entry.data, cover: toImageData({ mediaId: coverId }, file, deps.locale) };
  }
  return result;
}
