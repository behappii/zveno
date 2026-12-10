import { and, eq, inArray, sql } from 'drizzle-orm';
import { settings, type Database } from '../../../db/src/index.ts';
import type { SettingsStore } from './store.ts';
export class PostgresSettingsStore implements SettingsStore {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  async getMany(keys: readonly string[], locale: string) {
    if (!keys.length) return {};
    const rows = await this.db.select().from(settings).where(and(eq(settings.locale, locale), inArray(settings.key, [...keys])));
    return Object.fromEntries(rows.map((row) => [row.key, row.value]));
  }
  async setMany(values: Record<string, unknown>, locale: string) {
    const rows = Object.entries(values).map(([key, value]) => ({ key, locale, value }));
    if (!rows.length) return;
    await this.db.insert(settings).values(rows).onConflictDoUpdate({ target: [settings.key, settings.locale], set: { value: sql`excluded.value`, updatedAt: sql`now()` } });
  }
}
