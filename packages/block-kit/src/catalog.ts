import { isAbsolute } from 'node:path';
import type { BuilderBlock, ModuleDefinition } from '@zveno/module-kit';
import { defineBlock } from './define.ts';
import type { BlockField, ScalarField } from './types.ts';

export type { BuilderBlock, Props } from '@zveno/module-kit';
export { createCatalogRegistry } from './registry.ts';

export type Catalog = ReadonlyMap<string, BuilderBlock>;

function validComponent(owner: string, value: unknown) {
  if (typeof value !== 'string') return false;
  const prefix = `zveno:${owner}/blocks/`;
  return isAbsolute(value) || (value.startsWith(prefix) && /^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(value.slice(prefix.length)));
}

export function collectBlocks(modules: readonly ModuleDefinition[]): Catalog {
  const catalog = new Map<string, BuilderBlock>();
  for (const owner of modules) {
    for (const block of owner.builder?.blocks ?? []) {
      const key = `${owner.name}/${block.name}`;
      if (catalog.has(key)) throw new Error(`Duplicate builder block: ${key}`);
      try {
        defineBlock(block);
      } catch (cause) {
        throw new Error(`Block ${key}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
      if (!owner.blocks || !Object.hasOwn(owner.blocks, block.name) || !validComponent(owner.name, owner.blocks[block.name])) {
        throw new Error(`Missing absolute component path or prepared handle for builder block: ${key}`);
      }
      catalog.set(key, block);
    }
  }
  return catalog;
}

export type CatalogItem = Pick<BuilderBlock, 'label' | 'category' | 'version' | 'fields' | 'target' | 'container'>
  & { key: string };

// Определения могут содержать дополнительные параметры модуля даже внутри групп и списков.
function describeScalar(field: ScalarField): ScalarField {
  const { name, label, required, type } = field;
  const base = { name, label, ...(required !== undefined && { required }) };
  if (type === 'select') {
    return { ...base, type, options: field.options.map(({ value, label }) => ({ value, label })) };
  }
  if ((type === 'text' || type === 'textarea') && field.maxLength !== undefined) {
    return { ...base, type, maxLength: field.maxLength };
  }
  return { ...base, type };
}

function describeField(field: BlockField): BlockField {
  if (field.type !== 'group') return describeScalar(field);
  const { name, label, type, required, min, max, itemLabel, fields } = field;
  return {
    name, label, type, fields: fields.map(describeScalar),
    ...(required !== undefined && { required }),
    ...(min !== undefined && { min }),
    ...(max !== undefined && { max }),
    ...(itemLabel !== undefined && { itemLabel }),
  };
}

export function describeCatalog(catalog: Catalog): CatalogItem[] {
  return Array.from(catalog, ([key, { version, label, category, fields, target, container }]) => ({
    key, version, label, category, fields: fields.map(describeField),
    ...(target && { target }), ...(container && { container }),
  }));
}
