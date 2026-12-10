import { and, asc, eq } from 'drizzle-orm';
import { themes, settings, type Database } from '../../../db/src/index.ts';
import { themeManifestSchema } from '../../../theme-kit/src/manifest.ts';
import type { ThemeRecord, ThemeStore } from './store.ts';

function toRecord(row: typeof themes.$inferSelect): ThemeRecord {
  return { ...row, manifest: themeManifestSchema.parse(row.manifest) };
}
export class PostgresThemeStore implements ThemeStore {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  async list() { return (await this.db.select().from(themes).orderBy(asc(themes.name))).map(toRecord); }
  async get(name: string) {
    const [row] = await this.db.select().from(themes).where(eq(themes.name, name));
    return row ? toRecord(row) : null;
  }
  async upsert(record: ThemeRecord) {
    await this.db.insert(themes).values(record).onConflictDoUpdate({ target: themes.name, set: record });
  }
  async remove(name: string) { await this.db.delete(themes).where(eq(themes.name, name)); }
  async getSetting(key: string) {
    const [row] = await this.db.select().from(settings).where(and(eq(settings.key, key), eq(settings.locale, '')));
    return row?.value ?? null;
  }
  async setSetting(key: string, value: unknown) {
    await this.db.insert(settings).values({ key, locale: '', value }).onConflictDoUpdate({
      target: [settings.key, settings.locale], set: { value, updatedAt: new Date() },
    });
  }
  async deleteSetting(key: string) {
    await this.db.delete(settings).where(and(eq(settings.key, key), eq(settings.locale, '')));
  }
}
