import type { Database } from '../../../packages/db/src/index.ts';
import type { MigrationQueries } from '../../../packages/db/src/migrate.ts';
import type { ModuleBackfill, ModuleMaintenance, SiteContext } from '../../../packages/module-kit/src/index.ts';
import type { CmsContentProfile } from './entry-extension.ts';

const backfills: readonly ModuleBackfill[] = [
  {
    // Retain the journal key used by installations predating module backfills.
    id: 'cms-localized-settings', version: 1,
    async run(tx, site) {
      const { backfillLocalizedSettings } = await import('./site/backfill.ts');
      await backfillLocalizedSettings(tx as MigrationQueries, site.locales);
    },
  },
  {
    id: 'cms-search-index', version: 1, allowForce: true,
    async run(tx) {
      const { backfillSearchIndex } = await import('./search/backfill.ts');
      await backfillSearchIndex(tx as MigrationQueries);
    },
  },
];

export function createCmsMaintenance(profileFor: (site: SiteContext) => CmsContentProfile): ModuleMaintenance {
  return {
    backfills,
    async seed({ db, site, authorId }) {
      const { seedCms } = await import('./seed.ts');
      return seedCms(db as Database, profileFor(site), authorId);
    },
    commands: [{
      name: 'forms:purge',
      async run({ db }, args) {
        const { parsePurgeArgs, purgeSubmissions } = await import('./forms/retention.ts');
        const { apply } = parsePurgeArgs(args);
        const { PostgresFormSubmissionStore } = await import('./forms/store-postgres.ts');
        return purgeSubmissions({ store: new PostgresFormSubmissionStore(db as Database), now: new Date(), apply });
      },
    }],
  };
}
