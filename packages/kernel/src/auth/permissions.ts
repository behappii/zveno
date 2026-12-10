import {
  isRole,
  roleAtLeast,
  type ModuleDefinition,
  type PermissionDefinition,
  type Role,
} from '../../../module-kit/src/index.ts';

export const kernelPermissions: readonly PermissionDefinition[] = [
  { name: 'themes.manage', minRole: 'admin' },
  { name: 'media.upload', minRole: 'author' },
  { name: 'media.edit', minRole: 'editor' },
  { name: 'media.delete', minRole: 'editor' },
];

export class PermissionRegistry {
  private readonly byName = new Map<string, PermissionDefinition>();

  constructor(
    modules: readonly ModuleDefinition[],
    extra: readonly PermissionDefinition[] = kernelPermissions,
  ) {
    for (const permission of extra) this.add(permission, 'kernel');
    for (const module of modules) {
      for (const permission of module.permissions ?? []) this.add(permission, module.name);
    }
  }

  private add(permission: PermissionDefinition, owner: string) {
    if (typeof permission.name !== 'string' || permission.name === '') {
      throw new Error(`Permission name must be a non-empty string (module ${owner})`);
    }
    if (!isRole(permission.minRole)) {
      throw new Error(`Invalid role for permission ${permission.name}: ${String(permission.minRole)}`);
    }
    if (this.byName.has(permission.name)) {
      throw new Error(`Duplicate permission: ${permission.name}`);
    }
    this.byName.set(permission.name, permission);
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  allows(role: Role, name: string): boolean {
    const permission = this.byName.get(name);
    return permission ? roleAtLeast(role, permission.minRole) : false;
  }

  forRole(role: Role): string[] {
    return [...this.byName.values()]
      .filter((permission) => roleAtLeast(role, permission.minRole))
      .map((permission) => permission.name);
  }
}
