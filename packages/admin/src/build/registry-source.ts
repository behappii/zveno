import { isAbsolute } from 'node:path';
import type { ModuleDefinition } from '@zveno/module-kit';
import { checkAdminDefinition } from '@zveno/module-kit/registry';
import { menuGroup } from '../lib/router.ts';

export type AdminBuildModule = Pick<ModuleDefinition, 'name' | 'admin'>;

// Только для исходников издателя. Серверный реестр готовых пакетов не содержит путей на диске.
export function adminSources(modules: readonly AdminBuildModule[]) {
  const groups = [];
  const pages = [];
  const names = new Set<string>();
  for (const { name, admin } of modules) {
    if (!admin) continue;
    if (names.has(name)) throw new Error(`Duplicate admin module: ${name}`);
    names.add(name);
    checkAdminDefinition(name, admin);
    for (const page of admin.pages) {
      if (!isAbsolute(page.component)) {
        throw new Error(`Admin page component in ${name} must be an absolute path: ${page.component}`);
      }
      pages.push({ ...page, pattern: `/${name}/${page.path}` });
    }
    groups.push(menuGroup(name, admin.group.label, admin.menu));
  }
  return { groups, pages };
}

// Статический адаптер сохраняет прежний формат virtual:zveno-admin.
export function buildAdminRegistrySource(modules: readonly AdminBuildModule[]): string {
  const sources = adminSources(modules);
  const imports: string[] = [];
  const variables = new Map<string, string>();
  const pages = sources.pages.map(page => {
    let variable = variables.get(page.component);
    if (!variable) {
      variable = `Page${variables.size}`;
      variables.set(page.component, variable);
      imports.push(`import ${variable} from ${JSON.stringify(page.component)};`);
    }
    const standalone = page.standalone ? ', standalone: true' : '';
    return `{ pattern: ${JSON.stringify(page.pattern)}, component: ${variable}${standalone} }`;
  });
  return [
    ...imports,
    `export const menuGroups = ${JSON.stringify(sources.groups)};`,
    `export const pages = [${pages.join(', ')}];`,
    '',
  ].join('\n');
}
