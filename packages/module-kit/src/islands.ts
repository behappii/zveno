import { isAbsolute } from 'node:path';
import type { ModuleDefinition } from './index.ts';

const namePattern = /^[a-z][a-z0-9-]*$/;

export function moduleIslandDeclarations(module: ModuleDefinition): [name: string, source: string][] {
  return Object.entries(module.islands ?? {}).map(([name, source]) => {
    const id = `${module.name}.${name}`;
    if (!namePattern.test(module.name) || !namePattern.test(name)) {
      throw new Error(`Invalid island name: ${id}`);
    }
    if (typeof source !== 'string' || source.includes('\0') || !isAbsolute(source) || !source.endsWith('.svelte')) {
      throw new Error(`Island ${id} must point to an absolute .svelte path`);
    }
    return [id, source];
  });
}
