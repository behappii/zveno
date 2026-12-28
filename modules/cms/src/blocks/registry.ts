import type { BlockRegistry } from '@zveno/block-kit/registry';

export * from '@zveno/block-kit/registry';

export function getBlockVersions(blocks: BlockRegistry): Record<string, number> {
  return Object.fromEntries(blocks.describe().map(({ name, version }) => [name, version]));
}
