import type { BlockField } from './fields.ts';

export type BlockMigration = (props: Record<string, unknown>) => Record<string, unknown>;

export type BlockDefinition = {
  name: string;
  label: string;
  version: number;
  fields: readonly BlockField[];
  migrations?: Readonly<Record<number, BlockMigration>>;
};

function assertUniqueNames(names: string[], owner: string) {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`Duplicate field ${name} in ${owner}`);
    seen.add(name);
  }
}

export function defineBlock<T extends BlockDefinition>(definition: T): T {
  if (!/^[a-z][a-z0-9-]*$/.test(definition.name)) {
    throw new Error(`Invalid block name: ${definition.name}`);
  }
  if (!Number.isInteger(definition.version) || definition.version < 1) {
    throw new Error(`Block ${definition.name}: version must be an integer from 1`);
  }
  for (let version = 1; version < definition.version; version++) {
    if (typeof definition.migrations?.[version] !== 'function') {
      throw new Error(`Block ${definition.name}: missing migration from version ${version}`);
    }
  }
  assertUniqueNames(definition.fields.map((field) => field.name), definition.name);
  for (const field of definition.fields) {
    if (field.type === 'select' && field.options.length === 0) {
      throw new Error(`Block ${definition.name}: select ${field.name} needs options`);
    }
    if (field.type === 'group') {
      assertUniqueNames(field.fields.map((inner) => inner.name), `${definition.name}.${field.name}`);
      for (const inner of field.fields) {
        if (inner.type === 'select' && inner.options.length === 0) {
          throw new Error(`Block ${definition.name}: select ${field.name}.${inner.name} needs options`);
        }
      }
    }
  }
  return definition;
}
