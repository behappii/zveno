import { lockCmsWrites } from '../locks.ts';
import { sql } from 'drizzle-orm';
import { settings } from '@zveno/db/schema';
import type { MigrationQueries } from '@zveno/db/migrate';
import { scalar } from './types.ts';

export async function backfillLocalizedSettings(tx: MigrationQueries, locales: readonly string[]) {
  await lockCmsWrites(tx, sql`52873412`);
  const rows = await tx.execute(sql`SELECT value FROM settings WHERE key='site.name' AND locale=''`);
  if (!rows.length) return;
  const raw = rows[0].value;
  const value = scalar(raw);
  if (!value && raw !== '' && !(raw && typeof raw === 'object' && 'value' in raw && raw.value === '')) throw new Error('Invalid legacy site.name');
  for (const locale of locales) await tx.insert(settings).values({ key: 'site.name', locale, value }).onConflictDoNothing();
}
