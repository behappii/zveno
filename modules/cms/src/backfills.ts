import type { MigrationQueries } from '@zveno/db/migrate';
import type { ModuleBackfill } from '@zveno/module-kit';
import { backfillSearchIndex } from './search/backfill.ts';
import { backfillLocalizedSettings } from './site/backfill.ts';

export const backfills: readonly ModuleBackfill[] = [
  {
    // Retain the journal key used by installations predating module backfills.
    id: 'cms-localized-settings', version: 1,
    async run(tx, site) {
      await backfillLocalizedSettings(tx as MigrationQueries, site.locales);
    },
  },
  {
    id: 'cms-search-index', version: 1, allowForce: true,
    async run(tx) {
      await backfillSearchIndex(tx as MigrationQueries);
    },
  },
];
