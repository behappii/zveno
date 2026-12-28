import { canonicalJson } from './canonical-json.ts';
import { z } from 'zod';
import { logFields } from '@zveno/module-kit/logging';
import type { BlockDefinition } from './define.ts';
import { normalizeProps, propsSchema } from './fields.ts';
import type { BlockField } from './fields.ts';

export type StoredBlock = { type: string; version: number; props: Record<string, unknown> };

export class BlockMigrationError extends Error {
  block: string;
  version: number;

  constructor(block: string, version: number, options?: { cause?: unknown }) {
    super(`Block migration failed: ${block} v${version}`, options);
    this.name = 'BlockMigrationError';
    this.block = block;
    this.version = version;
  }
}

export function upgradeBlocks(
  registry: Pick<BlockRegistry, 'upgrade'>,
  blocks: readonly StoredBlock[],
  context: {
    /** @deprecated Kept for existing callers. Record identifiers are excluded from logs. */
    entryId?: number;
    log?: { error(obj: object, msg: string): void };
  } = {},
): StoredBlock[] {
  try {
    return blocks.map((block) => registry.upgrade(block).block);
  } catch (error) {
    if (error instanceof BlockMigrationError) {
      context.log?.error(logFields('block_migration_failed'), 'Block migration failed');
    }
    throw error;
  }
}

const shapeSchema = z.object({
  type: z.string().min(1),
  version: z.number().int().positive(),
  props: z.record(z.string(), z.unknown()),
}).strict();

export type ValidateOptions = {
  // Блоки, уже хранящиеся в записи: совпавшие с ними по содержимому не проверяются повторно.
  unchanged?: readonly unknown[];
};

export type ValidateResult = {
  blocks: StoredBlock[];
  errors: Record<string, string>;
  // Номера принятых без проверки блоков во входном списке.
  skipped: Set<number>;
};

export { canonicalJson };

export type BlockRegistry = {
  get(name: string): BlockDefinition | undefined;
  list(): readonly BlockDefinition[];
  upgrade(block: StoredBlock): { block: StoredBlock; known: boolean };
  validate(blocks: unknown, options?: ValidateOptions): ValidateResult;
  describe(): Array<{ name: string; label: string; version: number; fields: readonly BlockField[] }>;
};

export function createBlockRegistry(
  definitions: readonly BlockDefinition[],
  options: {
    richText?: z.ZodType;
    /** Alternate input keys for local definitions. Only known versions use the stored local key. */
    aliases?: ReadonlyMap<string, string>;
  } = {},
): BlockRegistry {
  const registry = new Map<string, RegisteredBlock>();
  for (const definition of definitions) {
    registerLocalBlock(registry, definition, options.richText);
  }
  return createRegistry(registry, options.aliases);
}

type RegisteredBlock = { definition: BlockDefinition; schema: z.ZodType };

function registerLocalBlock(
  registry: Map<string, RegisteredBlock>, definition: BlockDefinition, richText?: z.ZodType,
): RegisteredBlock {
  if (registry.has(definition.name)) throw new Error(`Duplicate block: ${definition.name}`);
  const entry = { definition, schema: propsSchema(definition.fields, richText) };
  registry.set(definition.name, entry);
  return entry;
}

// Имена в определениях и миграциях остаются локальными. В документе ключ включает владельца.
export function createCatalogRegistry(
  catalog: ReadonlyMap<string, BlockDefinition & { richText?: z.ZodType }>,
): BlockRegistry {
  const owners = new Map<string, Map<string, RegisteredBlock>>();
  const registry = new Map<string, RegisteredBlock>();
  const noRichText = z.never();
  for (const [key, definition] of catalog) {
    const owner = key.split('/')[0];
    const local = owners.get(owner) ?? new Map<string, RegisteredBlock>();
    owners.set(owner, local);
    registry.set(key, registerLocalBlock(local, definition, definition.richText ?? noRichText));
  }
  return createRegistry(registry);
}

function createRegistry(registry: ReadonlyMap<string, RegisteredBlock>, aliases?: ReadonlyMap<string, string>): BlockRegistry {
  const keyOf = (name: string) => registry.has(name) ? name : aliases?.get(name) ?? name;
  function upgrade(block: StoredBlock): { block: StoredBlock; known: boolean } {
    const type = keyOf(block.type);
    const definition = registry.get(type)?.definition;
    if (!definition || block.version > definition.version) return { block, known: false };
    let props = block.props;
    for (let version = block.version; version < definition.version; version++) {
      try {
        const next: unknown = definition.migrations![version](structuredClone(props));
        if (typeof next !== 'object' || next === null || Array.isArray(next)) {
          throw new Error('Migration must return an object');
        }
        props = next as Record<string, unknown>;
      } catch (cause) {
        throw new BlockMigrationError(block.type, version, { cause });
      }
    }
    return { block: { type, version: definition.version, props }, known: true };
  }

  function validate(input: unknown, options: ValidateOptions = {}): ValidateResult {
    const errors: Record<string, string> = {};
    const skipped = new Set<number>();
    if (!Array.isArray(input)) {
      return { blocks: [], errors: { blocks: 'Ожидается список блоков.' }, skipped };
    }
    const trusted = new Set((options.unchanged ?? []).map(canonicalJson));
    const blocks: StoredBlock[] = [];
    input.forEach((raw, index) => {
      if (trusted.size && trusted.has(canonicalJson(raw))) {
        skipped.add(index);
        blocks.push(raw as StoredBlock);
        return;
      }
      const shape = shapeSchema.safeParse(raw);
      if (!shape.success) {
        errors[`blocks.${index}`] = 'Блок описывается как { type, version, props }.';
        return;
      }
      let upgraded: { block: StoredBlock; known: boolean };
      try {
        upgraded = upgrade(shape.data);
      } catch (error) {
        if (!(error instanceof BlockMigrationError)) throw error;
        errors[`blocks.${index}`] = 'Не удалось обновить блок до текущей версии.';
        return;
      }
      const { block, known } = upgraded;
      if (!known) {
        blocks.push(shape.data);
        return;
      }
      const { definition, schema } = registry.get(block.type)!;
      const props = normalizeProps(definition.fields, block.props);
      const result = schema.safeParse(props);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const key = [`blocks.${index}.props`, ...issue.path].join('.');
          if (!(key in errors)) errors[key] = issue.message;
        }
        return;
      }
      blocks.push({ type: block.type, version: block.version, props: result.data as Record<string, unknown> });
    });
    return { blocks, errors, skipped };
  }

  return {
    get: (name) => registry.get(keyOf(name))?.definition,
    list: () => [...registry.values()].map(({ definition }) => definition),
    upgrade,
    validate,
    describe: () => [...registry].map(([name, { definition: { label, version, fields } }]) => ({
      name, label, version, fields,
    })),
  };
}
