import { runMigrations } from '../packages/db/src/migrate.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { ModuleRegistry } from '../packages/module-kit/src/registry.ts';
import { siteConfig } from '../site.config.ts';

export async function migrateSite() {
  const runtimeEnv = readRuntimeEnv();
  const registry = new ModuleRegistry(siteConfig.modules);
  const migrations = [
    ...siteConfig.coreMigrations,
    ...registry.modules.flatMap((module) => module.migrations ?? []),
  ];

  await runMigrations(migrations, runtimeEnv.databaseUrl, async (db) => {
    if (registry.modules.some((module) => module.name === 'cms')) {
      const { backfillSearchIndex } = await import('../modules/cms/src/search/backfill.ts');
      const { backfillLocalizedSettings } = await import('../modules/cms/src/site/backfill.ts');
      await backfillLocalizedSettings(db, siteConfig.locales);
      await backfillSearchIndex(db);
    }
  });
  console.log(`Applied migrations for ${siteConfig.name}.`);
}

if (import.meta.main) await migrateSite();
