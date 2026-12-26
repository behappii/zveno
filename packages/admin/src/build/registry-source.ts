import { isAbsolute } from 'node:path';
import type { ModuleDefinition } from '../../../module-kit/src/index.ts';

export type AdminBuildModule = Pick<ModuleDefinition, 'name' | 'admin'>;

const pathPattern = /^[a-z0-9-]+(?:\/:?[a-z0-9-]+)*$/;

// Текст виртуального модуля virtual:zveno-admin: меню и страницы всех модулей.
export function buildAdminRegistrySource(modules: readonly AdminBuildModule[]): string {
  const imports: string[] = [];
  const variables = new Map<string, string>();
  const groups: unknown[] = [];
  const pages: string[] = [];
  const patterns = new Set<string>();

  for (const module of modules) {
    const admin = module.admin;
    if (!admin) continue;

    const ownPaths = new Set<string>();
    for (const page of admin.pages) {
      if (!pathPattern.test(page.path)) {
        throw new Error(`Invalid admin page path in ${module.name}: ${page.path}`);
      }
      if (!isAbsolute(page.component)) {
        throw new Error(`Admin page component in ${module.name} must be an absolute path: ${page.component}`);
      }
      const pattern = `/${module.name}/${page.path}`;
      if (patterns.has(pattern)) throw new Error(`Duplicate admin page: ${pattern}`);
      patterns.add(pattern);
      ownPaths.add(page.path);

      let variable = variables.get(page.component);
      if (!variable) {
        variable = `Page${variables.size}`;
        variables.set(page.component, variable);
        imports.push(`import ${variable} from ${JSON.stringify(page.component)};`);
      }
      const standalone = page.standalone ? ', standalone: true' : '';
      pages.push(`{ pattern: ${JSON.stringify(pattern)}, component: ${variable}${standalone} }`);
    }

    for (const item of admin.menu) {
      if (!ownPaths.has(item.path)) {
        throw new Error(`Admin menu item "${item.path}" has no page in ${module.name}`);
      }
    }
    groups.push({
      module: module.name,
      label: admin.group.label,
      items: admin.menu.map((item) => ({
        label: item.label,
        href: `/admin/${module.name}/${item.path}`,
        permission: item.permission ?? null,
      })),
    });
  }

  return [
    ...imports,
    `export const menuGroups = ${JSON.stringify(groups)};`,
    `export const pages = [${pages.join(', ')}];`,
    '',
  ].join('\n');
}
