import { createDb } from '../../packages/db/src/index.ts';
import type { SiteConfig, SiteContext } from '../../packages/module-kit/src/index.ts';
import { ModuleRegistry } from '../../packages/module-kit/src/registry.ts';

function siteContext({ name, locales, defaultLocale }: SiteConfig): SiteContext {
  return { name, locales, defaultLocale };
}

export function prepareModuleSeed(config: SiteConfig) {
  const { modules } = new ModuleRegistry(config.modules);
  return async (db: unknown, authorId: number) => {
    const messages: string[] = [];
    for (const module of modules) {
      const message = await module.maintenance?.seed?.({ db, authorId, site: siteContext(config) });
      if (message) messages.push(message);
    }
    return messages;
  };
}

export class MaintenanceUnavailable extends Error {}

export async function runMaintenanceCommand(
  config: SiteConfig, moduleName: string, name: string, args: readonly string[], url?: string,
) {
  const { modules } = new ModuleRegistry(config.modules);
  const owner = modules.find(module => module.name === moduleName);
  const command = owner?.maintenance?.commands?.find(item => item.name === name);
  if (!command) throw new MaintenanceUnavailable('Maintenance command unavailable');
  const connection = createDb(url);
  try {
    return await command.run({ db: connection.db, site: siteContext(config) }, args);
  } finally {
    await connection.close();
  }
}

export async function runMaintenanceCli(moduleName: string, name: string, args: readonly string[]) {
  try {
    const { siteConfig } = await import('../../site.config.ts');
    const result = await runMaintenanceCommand(siteConfig, moduleName, name, args);
    console.log(JSON.stringify(result));
  } catch (error) {
    if (error instanceof MaintenanceUnavailable) {
      console.log(JSON.stringify({ status: 'unavailable', module: moduleName, command: name }));
      process.exitCode = 1;
      return;
    }
    // Arguments and database errors can contain private values.
    throw new Error('Maintenance command failed. Check the arguments and database configuration.');
  }
}
