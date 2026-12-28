import { sql } from 'drizzle-orm';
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
  });
  console.log(`Applied migrations for ${siteConfig.name}.`);
}

if (import.meta.main) await migrateSite();
