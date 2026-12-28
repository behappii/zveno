import type { ModuleDefinition } from './index.ts';

export class ModuleRegistry {
  readonly modules: readonly ModuleDefinition[];

  constructor(modules: readonly ModuleDefinition[]) {
    this.modules = topologicalOrder(modules);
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
