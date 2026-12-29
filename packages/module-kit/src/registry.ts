import type { AdminDefinition, ModuleDefinition, RequiredTemplate } from './index.ts';

/** Navigation must be usable by the shell before an operator can activate it. */
export function checkAdminDefinition(name: string, admin: Pick<AdminDefinition, 'group' | 'menu'> & {
  pages: readonly { path: string; standalone?: boolean }[];
}) {
  const paths = new Set<string>();
  const menu = new Set<string>();
  if (typeof admin.group?.label !== 'string' || !Array.isArray(admin.pages) || !Array.isArray(admin.menu)) {
    throw new Error('Invalid admin module: ' + name);
  }
  for (const { path, standalone } of admin.pages) {
    if (typeof path !== 'string' || !/^[a-z0-9-]+(?:\/:?[a-z0-9-]+)*$/.test(path)) {
      throw new Error(`Invalid admin page path in ${name}: ${path}`);
    }
    if (paths.has(path)) throw new Error(`Duplicate admin page: /${name}/${path}`);
    if (standalone !== undefined && typeof standalone !== 'boolean') throw new Error('Invalid admin page in ' + name);
    paths.add(path);
  }
  for (const { label, path, permission } of admin.menu) {
    if (!paths.has(path)) throw new Error(`Admin menu item "${path}" has no page in ${name}`);
    if (typeof label !== 'string' || menu.has(path)
      || (permission !== undefined && (typeof permission !== 'string' || !permission))) {
      throw new Error('Invalid admin menu in ' + name);
    }
    menu.add(path);
  }
}

type BlockProvider = Pick<ModuleDefinition, 'name' | 'blocks' | 'blockAliases'>;
const blockName = /^[a-z][a-z0-9-]*$/;

/** Resolve short keys once per site or standalone build, independently of module order. */
export function collectBlockAliases(modules: readonly BlockProvider[]): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const { name, blocks, blockAliases } of modules) {
    if (blockAliases === undefined) continue;
    if (!blockAliases || typeof blockAliases !== 'object' || Array.isArray(blockAliases)) {
      throw new Error(`Invalid block aliases in ${name}`);
    }
    for (const [alias, local] of Object.entries(blockAliases)) {
      if (!blockName.test(alias) || typeof local !== 'string' || !blockName.test(local)
        || !blocks || !Object.hasOwn(blocks, local) || typeof blocks[local] !== 'string' || !blocks[local]) {
        throw new Error(`Invalid block alias in ${name}: ${alias} -> ${local}`);
      }
      const target = `${name}/${local}`;
      const previous = aliases.get(alias);
      if (previous) throw new Error(`Duplicate block alias ${alias}: ${previous} and ${target}`);
      aliases.set(alias, target);
    }
  }
  return aliases;
}

function templateRequirements(module: ModuleDefinition): RequiredTemplate[] {
  const { templates = {}, templateSamples } = module;
  const keys = Object.keys(templates);
  if (templateSamples === undefined) return keys.map(key => ({ name: `${module.name}/${key}` }));
  if (!templateSamples || typeof templateSamples !== 'object' || Array.isArray(templateSamples)) {
    throw new Error(`Invalid template samples in ${module.name}`);
  }
  for (const key of Object.keys(templateSamples)) {
    if (!Object.hasOwn(templates, key)) throw new Error(`Unexpected template sample: ${module.name}/${key}`);
  }
  return keys.map(key => {
    const name = `${module.name}/${key}`;
    if (!Object.hasOwn(templateSamples, key) || typeof templateSamples[key] !== 'function') {
      throw new Error(`Missing template sample: ${name}`);
    }
    return { name, sample: templateSamples[key] };
  });
}

export class ModuleRegistry {
  readonly modules: readonly ModuleDefinition[];
  readonly requiredTemplates: readonly RequiredTemplate[];

  constructor(modules: readonly ModuleDefinition[], locales: readonly string[] = []) {
    this.modules = topologicalOrder(modules);
    collectBlockAliases(this.modules);
    this.requiredTemplates = this.modules.flatMap(templateRequirements);
    const owners = new Map(['api', 'admin', 'themes', 'media'].map(prefix => [prefix, 'kernel']));
    for (const locale of locales) {
      if (owners.has(locale)) throw new Error(`Conflicting site locale /${locale}, reserved by ${owners.get(locale)}`);
      owners.set(locale, 'site locale');
    }
    for (const module of this.modules) {
      if (module.publicPrefixes !== undefined && !Array.isArray(module.publicPrefixes)) {
        throw new Error(`Invalid public prefixes in ${module.name}`);
      }
      for (const prefix of module.publicPrefixes ?? []) {
        if (typeof prefix !== 'string' || !/^[a-z][a-z0-9-]*$/.test(prefix)) {
          throw new Error(`Invalid public prefix in ${module.name}: ${prefix}`);
        }
        const owner = owners.get(prefix);
        if (owner) throw new Error(`Conflicting public path /${prefix}/:slug in ${module.name}, reserved by ${owner}`);
        owners.set(prefix, module.name);
      }
    }
    for (const module of this.modules) {
      const result: unknown = module.validateComposition?.({ modules: this.modules, locales });
      if (result !== undefined) {
        // A JavaScript caller can bypass the return type. Never leave a rejected promise unhandled.
        if (result instanceof Promise) void result.catch(() => {});
        throw new Error(`Module ${module.name}: validateComposition must be synchronous and return nothing`);
      }
    }
  }

  get(name: string): ModuleDefinition {
    const module = this.modules.find((candidate) => candidate.name === name);
    if (!module) throw new Error(`Module not registered: ${name}`);
    return module;
  }
}

export function topologicalOrder(
  modules: readonly ModuleDefinition[],
): readonly ModuleDefinition[] {
  const byName = new Map<string, ModuleDefinition>();
  for (const module of modules) {
    if (byName.has(module.name)) {
      throw new Error(`Duplicate module: ${module.name}`);
    }
    const maintenance = module.maintenance;
    if (maintenance?.seed !== undefined && typeof maintenance.seed !== 'function') {
      throw new Error(`Invalid maintenance seed in module ${module.name}`);
    }
    const commands = new Set<string>();
    for (const { name, run } of maintenance?.commands ?? []) {
      if (typeof name !== 'string' || !/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)*$/.test(name)
        || commands.has(name) || typeof run !== 'function') {
        throw new Error(`Invalid or duplicate maintenance command in module ${module.name}`);
      }
      commands.add(name);
    }
    byName.set(module.name, module);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: ModuleDefinition[] = [];

  function visit(name: string, chain: string[]) {
    if (visited.has(name)) return;
    if (visiting.has(name)) {
      throw new Error(`Circular module dependency: ${[...chain, name].join(' -> ')}`);
    }
    const module = byName.get(name);
    if (!module) {
      throw new Error(`Missing module dependency: ${name}`);
    }
    visiting.add(name);
    for (const dependency of module.requires ?? []) visit(dependency, [...chain, name]);
    visiting.delete(name);
    visited.add(name);
    ordered.push(module);
  }

  for (const module of modules) visit(module.name, []);
  return ordered;
}
