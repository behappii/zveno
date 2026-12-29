import { collectBlockAliases } from '@zveno/module-kit/registry';

export const rendererApiVersion = '0.1.0';

export type BuildModule = {
  name: string;
  templates?: Readonly<Record<string, string>>;
  optionalTemplates?: Readonly<Record<string, string>>;
  blocks?: Readonly<Record<string, string>>;
  blockAliases?: Readonly<Record<string, string>>;
  builder?: { blocks?: readonly { name: string }[] };
};

export function moduleTemplates(modules: readonly BuildModule[]): ReadonlyMap<string, string> {
  const templates = new Map<string, string>();
  for (const module of modules) {
    for (const collection of [module.templates, module.optionalTemplates]) {
      for (const [key, source] of Object.entries(collection ?? {})) {
        const name = `${module.name}/${key}`;
        if (templates.has(name)) throw new Error(`Duplicate template identifier: ${name}`);
        templates.set(name, source);
      }
    }
  }
  return templates;
}

// Static builds and release composition must resolve stored aliases and Builder keys identically.
export function moduleBlocks(modules: readonly BuildModule[], selection: readonly string[]) {
  const aliases = collectBlockAliases(modules);
  const selected = new Set(selection);
  const builder = new Set<string>();
  const sources = new Map<string, string>();
  const blocks = new Map<string, string>();
  for (const module of modules) {
    const builderNames = new Set<string>();
    for (const { name } of module.builder?.blocks ?? []) {
      const qualified = `${module.name}/${name}`;
      if (builder.has(qualified)) throw new Error(`Duplicate builder block identifier: ${qualified}`);
      const source = module.blocks?.[name];
      if (!module.blocks || !Object.hasOwn(module.blocks, name) || !source) {
        throw new Error(`Missing component for builder block: ${qualified}`);
      }
      builder.add(qualified);
      builderNames.add(name);
    }
    for (const [block, source] of Object.entries(module.blocks ?? {})) {
      const qualified = `${module.name}/${block}`;
      if (sources.has(qualified)) throw new Error(`Duplicate block identifier: ${qualified}`);
      sources.set(qualified, source);
      // Older non-Builder modules exposed local names directly to short-key manifests.
      if (module.blockAliases === undefined && !block.includes('/') && !builderNames.has(block) && selected.has(block)) {
        if (aliases.has(block)) throw new Error(`Duplicate block identifier: ${block}`);
        aliases.set(block, qualified);
      }
    }
  }
  for (const [alias, qualified] of aliases) {
    if (selected.has(qualified)) selected.add(alias);
  }
  for (const key of selected) {
    const qualified = aliases.get(key) ?? key;
    if (sources.has(qualified)) blocks.set(key, qualified);
  }
  return { builder, blocks, sources };
}
