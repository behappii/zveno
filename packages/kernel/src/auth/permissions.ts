import {
  isRole,
  roleAtLeast,
  type ModuleDefinition,
  type PermissionDefinition,
  type Role,
} from '@zveno/module-kit';
import type { StoredSession } from './store.ts';

const ownerOnly = ['themes.install', 'extensions.install', 'extensions.manage', 'extensions.purge'];

export const kernelPermissions: readonly PermissionDefinition[] = [
  { name: 'site.manage', minRole: 'admin' },
  { name: 'themes.manage', minRole: 'admin' },
  { name: 'extensions.read', minRole: 'admin' },
  ...ownerOnly.map(name => ({ name, minRole: 'admin' as const })),
  { name: 'media.upload', minRole: 'author' },
  { name: 'media.edit', minRole: 'editor' },
  { name: 'media.delete', minRole: 'editor' },
];

export class PermissionRegistry {
  private readonly byName = new Map<string, PermissionDefinition>();

  constructor(
    modules: readonly ModuleDefinition[],
    extra: readonly PermissionDefinition[] = kernelPermissions,
    private readonly policy: { themesAvailable?: boolean; themeInstallSince?: number } = {},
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

  private canGrant(role: Role, name: string, createdAt: Date | undefined, isOwner: boolean): boolean {
    if (ownerOnly.includes(name) && (!isOwner || role !== 'admin')) return false;
    if (this.policy.themesAvailable === false && (name === 'themes.manage' || name === 'themes.install')) return false;
    if (name === 'themes.install') {
      const since = this.policy.themeInstallSince;
      if (since === undefined || !createdAt || !(createdAt.getTime() >= since)) return false;
    }
    const permission = this.byName.get(name);
    return permission ? roleAtLeast(role, permission.minRole) : false;
  }

  allows(role: Role, name: string, createdAt?: Date): boolean {
    return this.canGrant(role, name, createdAt, false);
  }

  forRole(role: Role, createdAt?: Date): string[] {
    return [...this.byName.keys()].filter((name) => this.allows(role, name, createdAt));
  }

  forSession(user: StoredSession['user'], createdAt: Date): string[] {
    return [...this.byName.keys()].filter(name => this.canGrant(user.role, name, createdAt, !!user.ownerEpoch));
  }
}
