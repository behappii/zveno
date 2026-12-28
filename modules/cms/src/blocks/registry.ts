import { createBlockRegistry as createLocalRegistry, type BlockRegistry } from '@zveno/block-kit/registry';
import type { BlockDefinition } from './define.ts';
import type { z } from 'zod';
import { cmsStoredKeys } from './aliases.ts';

export * from '@zveno/block-kit/registry';

export function createBlockRegistry(definitions: readonly BlockDefinition[], options: { richText?: z.ZodType } = {}) {
  return createLocalRegistry(definitions, { ...options, aliases: cmsStoredKeys });
}

export function getBlockVersions(blocks: BlockRegistry): Record<string, number> {
  const versions = Object.fromEntries(blocks.describe().map(({ name, version }) => [name, version]));
  for (const [qualified, key] of cmsStoredKeys) {
    if (Object.hasOwn(versions, key)) versions[qualified] = versions[key];
  }
  return versions;
}
