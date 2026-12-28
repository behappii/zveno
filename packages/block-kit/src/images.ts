import type { ResolvedMedia } from '@zveno/module-kit';
import type { BlockRegistry, StoredBlock } from './registry.ts';

export type ImageData = {
  src: string;
  width: number;
  height: number;
  alt: string;
  sources: Array<{ type: 'image/avif' | 'image/webp'; srcset: string }>;
};

export type ImageRef = { path: string; mediaId: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isImageValue(value: unknown): value is { mediaId: number; alt?: unknown } {
  return isRecord(value) && Number.isInteger(value.mediaId) && (value.mediaId as number) > 0;
}

// Блоки текущей версии: у старых версий и неизвестных блоков описания полей нет.
function knownBlock(registry: BlockRegistry, block: unknown) {
  if (!isRecord(block) || typeof block.type !== 'string' || !isRecord(block.props)) return null;
  const definition = registry.get(block.type);
  return definition && block.version === definition.version ? definition : null;
}

// Пути вида blocks.0.props.items.1.image совпадают с ключами ошибок валидации.
export function collectImageRefs(blocks: readonly unknown[], registry: BlockRegistry): ImageRef[] {
  const refs: ImageRef[] = [];
  blocks.forEach((block, index) => {
    const definition = knownBlock(registry, block);
    if (!definition) return;
    const props = (block as StoredBlock).props;
    const base = `blocks.${index}.props`;
    for (const field of definition.fields) {
      const value = props[field.name];
      if (field.type === 'image' && isImageValue(value)) {
        refs.push({ path: `${base}.${field.name}`, mediaId: value.mediaId });
      } else if (field.type === 'group' && Array.isArray(value)) {
        value.forEach((item, itemIndex) => {
          if (!isRecord(item)) return;
          for (const inner of field.fields) {
            if (inner.type === 'image' && isImageValue(item[inner.name])) {
              refs.push({
                path: `${base}.${field.name}.${itemIndex}.${inner.name}`,
                mediaId: (item[inner.name] as { mediaId: number }).mediaId,
              });
            }
          }
        });
      }
    }
  });
  return refs;
}

export function collectMediaIds(blocks: readonly unknown[], registry: BlockRegistry): number[] {
  return [...new Set(collectImageRefs(blocks, registry).map((ref) => ref.mediaId))];
}

function sourceSet(media: ResolvedMedia, format: 'avif' | 'webp') {
  return media.variants
    .filter((variant) => variant.format === format)
    .sort((a, b) => a.width - b.width)
    .map((variant) => `${variant.url} ${variant.width}w`)
    .join(', ');
}

export function toImageData(value: { mediaId: number; alt?: unknown }, media: ResolvedMedia, locale: string): ImageData {
  const sources: ImageData['sources'] = [];
  for (const [format, type] of [['avif', 'image/avif'], ['webp', 'image/webp']] as const) {
    const srcset = sourceSet(media, format);
    if (srcset) sources.push({ type, srcset });
  }
  const own = typeof value.alt === 'string' ? value.alt : '';
  return {
    src: media.url,
    width: media.width,
    height: media.height,
    alt: own || media.alt[locale] || '',
    sources,
  };
}

// Поле заменяется готовым ImageData; нет файла — поле убирается. Вход не меняется.
export function resolveImages(
  blocks: readonly StoredBlock[],
  registry: BlockRegistry,
  media: ReadonlyMap<number, ResolvedMedia>,
  locale: string,
): StoredBlock[] {
  const replace = (value: unknown) => {
    const file = isImageValue(value) ? media.get(value.mediaId) : undefined;
    return file ? toImageData(value as { mediaId: number; alt?: unknown }, file, locale) : undefined;
  };
  return blocks.map((block) => {
    const definition = knownBlock(registry, block);
    if (!definition) return block;
    const props: Record<string, unknown> = { ...block.props };
    for (const field of definition.fields) {
      if (field.type === 'image' && field.name in props) {
        const image = replace(props[field.name]);
        if (image) props[field.name] = image;
        else delete props[field.name];
      } else if (field.type === 'group' && Array.isArray(props[field.name])) {
        props[field.name] = (props[field.name] as unknown[]).map((item) => {
          if (!isRecord(item)) return item;
          const copy: Record<string, unknown> = { ...item };
          for (const inner of field.fields) {
            if (inner.type !== 'image' || !(inner.name in copy)) continue;
            const image = replace(copy[inner.name]);
            if (image) copy[inner.name] = image;
            else delete copy[inner.name];
          }
          return copy;
        });
      }
    }
    return { ...block, props };
  });
}
