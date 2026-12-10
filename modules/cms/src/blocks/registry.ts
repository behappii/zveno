import { z } from 'zod';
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
  context: { entryId?: number; log?: { error(obj: object, msg: string): void } } = {},
): StoredBlock[] {
  try {
    return blocks.map((block) => registry.upgrade(block).block);
  } catch (error) {
    if (error instanceof BlockMigrationError) {
      context.log?.error(
        { entryId: context.entryId, block: error.block, version: error.version, err: error },
        error.message,
      );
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

// Сравнение по содержимому без учёта порядка ключей.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export type BlockRegistry = {
  get(name: string): BlockDefinition | undefined;
  list(): readonly BlockDefinition[];
  upgrade(block: StoredBlock): { block: StoredBlock; known: boolean };
  validate(blocks: unknown, options?: ValidateOptions): ValidateResult;
  describe(): Array<{ name: string; label: string; version: number; fields: readonly BlockField[] }>;
};

export function createBlockRegistry(
  definitions: readonly BlockDefinition[],
  options: { richText?: z.ZodType } = {},
): BlockRegistry {
  const byName = new Map<string, BlockDefinition>();
  const schemas = new Map<string, z.ZodType>();
  for (const definition of definitions) {
    if (byName.has(definition.name)) throw new Error(`Duplicate block: ${definition.name}`);
    byName.set(definition.name, definition);
    schemas.set(definition.name, propsSchema(definition.fields, options.richText));
  }

  function upgrade(block: StoredBlock): { block: StoredBlock; known: boolean } {
    const definition = byName.get(block.type);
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
    return { block: { type: block.type, version: definition.version, props }, known: true };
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
      const definition = byName.get(block.type)!;
      const props = normalizeProps(definition.fields, block.props);
      const result = schemas.get(block.type)!.safeParse(props);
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
    get: (name) => byName.get(name),
    list: () => [...byName.values()],
    upgrade,
    validate,
    describe: () => [...byName.values()].map(({ name, label, version, fields }) => ({
      name, label, version, fields,
    })),
  };
}
