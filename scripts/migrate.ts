import { sql } from 'drizzle-orm';
import { runMigrations, type MigrationBackfill, type MigrationDatabase } from '../packages/db/src/migrate.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import type { SiteConfig } from '../packages/module-kit/src/index.ts';
import { ModuleRegistry } from '../packages/module-kit/src/registry.ts';

export function siteMigrationPlan(config: SiteConfig) {
  const { name, locales, defaultLocale } = config;
  const { modules } = new ModuleRegistry(config.modules);
  const migrations = [...config.coreMigrations, ...modules.flatMap(module => module.migrations ?? [])];
  const backfills: MigrationBackfill[] = [];
  for (const module of modules) {
    for (const task of module.maintenance?.backfills ?? []) {
      if (!task.id.startsWith(`${module.name}-`)) {
        throw new Error(`Backfill ${task.id} must be prefixed with ${module.name}-`);
      }
      backfills.push({
        id: task.id, version: task.version, allowForce: task.allowForce,
        run: tx => task.run(tx, { name, locales, defaultLocale }),
      });
    }
  }
  return { migrations, backfills };
}

async function deployGrants(db: MigrationDatabase) {
  // Keep an empty import target free of default ACLs until after restoration.
  // Reconcile restored and newly created objects while still holding the migration lock.
  if (process.env.ZVENO_DEPLOY_GRANTS === '1') {
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        DO $$ BEGIN
          IF current_user <> 'zveno_owner' OR current_database() <> 'zveno'
            OR current_schema() IS DISTINCT FROM 'public' THEN
            RAISE EXCEPTION 'Deployment grants require zveno_owner on zveno.public';
          END IF;
        END $$;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO zveno_app;
        REVOKE ALL ON TABLE public._zveno_migrations FROM zveno_app;
        GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO zveno_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public
          GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO zveno_app;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO zveno_app;
      `);
    });
  }
}

export async function migrateSite(args: readonly string[] = []) {
  if (args.length && (args.length !== 2 || args[0] !== '--force-backfill' || !args[1])) {
    throw new Error('Usage: cms migrate [--force-backfill <id>]');
  }
  const { siteConfig } = await import('../site.config.ts');
  const { migrations, backfills } = siteMigrationPlan(siteConfig);
  await runMigrations(migrations, readRuntimeEnv().databaseUrl, {
    backfills, forceBackfill: args[1], after: deployGrants,
  });
  console.log(`Applied migrations for ${siteConfig.name}.`);
}

if (import.meta.main) await migrateSite(process.argv.slice(2));
