import { sql } from 'drizzle-orm';
import { assertMigrationPlan, runMigrations, type MigrationBackfill, type MigrationDatabase } from '@zveno/db/migrate';
import { readRuntimeEnv } from '@zveno/kernel/env';
import type { SiteConfig } from '@zveno/module-kit';
import { ModuleRegistry } from '@zveno/module-kit/registry';

export function siteMigrationPlan(config: SiteConfig) {
  const { name, locales, defaultLocale } = config;
  const { modules } = new ModuleRegistry(config.modules, config.locales);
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
  assertMigrationPlan(migrations, backfills);
  return { migrations, backfills };
}

// Upgrades can go directly through migrate without running bootstrap again.
// Remove old grants before the first CREATE, including on a failed upgrade.
// Repeat after restore/migration under the same schema lock. Only ordinary
// owner tables and sequences get automatic grants, never updatable views.
export async function deployGrants(db: MigrationDatabase, phase: 'before' | 'after') {
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      DO $$ BEGIN
        IF current_user <> 'zveno_owner' OR current_database() <> 'zveno'
          OR current_schema() IS DISTINCT FROM 'public' THEN
          RAISE EXCEPTION 'Deployment grants require zveno_owner on zveno.public';
        END IF;
      END $$;
      SET LOCAL search_path = pg_catalog;
      ALTER DEFAULT PRIVILEGES REVOKE ALL ON TABLES FROM PUBLIC, zveno_app;
      ALTER DEFAULT PRIVILEGES REVOKE ALL ON SEQUENCES FROM PUBLIC, zveno_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, zveno_app;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, zveno_app;
      REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, zveno_app;
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, zveno_app;
      DO $$
      DECLARE relation record;
      BEGIN
        FOR relation IN
          SELECT relname, relkind, relowner FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'S')
        LOOP
          IF starts_with(relation.relname, 'extension_') OR relation.relname = '_zveno_migrations' THEN
            IF relation.relowner <> 'zveno_owner'::regrole THEN
              RAISE EXCEPTION 'Unexpected owner of public.%', relation.relname;
            END IF;
          ELSIF relation.relname = 'users' AND relation.relowner = 'zveno_owner'::regrole THEN
            -- Login locks a user with FOR UPDATE. Do not let the app write
            -- credentials, create admins, or reassign a numeric account.
            GRANT SELECT, UPDATE (created_at) ON public.users TO zveno_app;
          ELSIF relation.relowner = 'zveno_owner'::regrole THEN
            IF relation.relkind = 'S' THEN
              EXECUTE format('GRANT USAGE ON SEQUENCE public.%I TO zveno_app', relation.relname);
            ELSE
              EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO zveno_app', relation.relname);
            END IF;
          END IF;
        END LOOP;
      END $$;
    `);
    if (phase === 'after') {
      await tx.execute(sql`
        GRANT SELECT ON public.extension_versions, public.extension_generations,
          public.extension_packages, public.extension_active TO zveno_app;
        GRANT SELECT (site_id, owner_id, epoch) ON public.extension_site TO zveno_app;
        GRANT SELECT (media_id) ON public.extension_retained_media TO zveno_app;
        GRANT SELECT (id), INSERT (plan_id, actor_id, package_key, version, action,
          site_id, owner_id, owner_epoch, session_id, command) ON public.extension_requests TO zveno_app;
        GRANT SELECT (request_id, binding, reply) ON public.extension_request_results TO zveno_app;
        GRANT SELECT (id, stage, generation, target, action, key) ON public.extension_operation_status TO zveno_app;
      `);
    }
  });
}

export async function migrateSite(args: readonly string[] = []) {
  if (args.length && (args.length !== 2 || args[0] !== '--force-backfill' || !args[1])) {
    throw new Error('Usage: cms migrate [--force-backfill <id>]');
  }
  const { sourceSite } = await import('./lib/site-source.ts');
  const siteConfig = await sourceSite((await import('../site.config.ts')).siteConfig);
  const { migrations, backfills } = siteMigrationPlan(siteConfig);
  const deployment = process.env.ZVENO_DEPLOY_GRANTS === '1';
  await runMigrations(migrations, readRuntimeEnv().databaseUrl, {
    backfills, forceBackfill: args[1],
    before: deployment ? db => deployGrants(db, 'before') : undefined,
    after: deployment ? db => deployGrants(db, 'after') : undefined,
  });
  console.log(`Applied migrations for ${siteConfig.name}.`);
}

if (import.meta.main) await migrateSite(process.argv.slice(2));
