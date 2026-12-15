import { lockCmsWrites } from '../locks.ts';
import { sql } from 'drizzle-orm';
import { settings } from '../../../../packages/db/src/index.ts';
import type { MigrationDatabase } from '../../../../packages/db/src/migrate.ts';
import { scalar } from './types.ts';
export async function backfillLocalizedSettings(db: MigrationDatabase, locales: readonly string[]) {
  await db.transaction(async (tx) => {
    await lockCmsWrites(tx, sql`52873412`);
    const marker = await tx.execute(sql`SELECT id FROM _zveno_migrations WHERE id='cms-localized-settings-v1'`);
    if (marker.length) return;
    const rows = await tx.execute(sql`SELECT value FROM settings WHERE key='site.name' AND locale=''`);
    if (rows.length) {
      const raw = rows[0].value;
      const value = scalar(raw);
      if (!value && raw !== '' && !(raw && typeof raw === 'object' && 'value' in raw && raw.value === '')) throw new Error('Invalid legacy site.name');
      for (const locale of locales) await tx.insert(settings).values({ key: 'site.name', locale, value }).onConflictDoNothing();
    }
    await tx.execute(sql`INSERT INTO _zveno_migrations(id) VALUES ('cms-localized-settings-v1')`);
  });
}
