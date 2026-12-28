import type { MigrationQueries } from '../../../packages/db/src/migrate.ts';
import type { ModuleMaintenance } from '../../../packages/module-kit/src/index.ts';

export const cmsMaintenance = {
  backfills: [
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
  ],
} satisfies ModuleMaintenance;
