import { and, asc, eq, like } from 'drizzle-orm';
import { themes, settings, type Database } from '../../../db/src/index.ts';
import { themeManifestSchema } from '../../../theme-kit/src/manifest.ts';
import { ApiError } from '../../../module-kit/src/index.ts';
import { PostgresMediaStore } from '../media/store-postgres.ts';
import { themeSettingsPrefix, type ThemeRecord, type ThemeStore } from './store.ts';

function toRecord(row: typeof themes.$inferSelect): ThemeRecord {
  return { ...row, manifest: themeManifestSchema.parse(row.manifest) };
}
export class PostgresThemeStore implements ThemeStore {
  constructor(readonly db: Database) {}
  async list() { return (await this.db.select().from(themes).orderBy(asc(themes.name))).map(toRecord); }
  async listThemeSettings() {
    const rows = await this.db.select({ key: settings.key, value: settings.value }).from(settings)
      .where(and(eq(settings.locale, ''), like(settings.key, `${themeSettingsPrefix}%`))).orderBy(asc(settings.key));
    return new Map(rows.map(({ key, value }) => [key.slice(themeSettingsPrefix.length), value]));
  }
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
  forTransaction(transaction: unknown) {
    return new PostgresThemeStore(transaction as Database);
  }
  async setSetting(key: string, value: unknown, mediaIds: readonly number[] = []): Promise<void> {
    if (mediaIds.length) {
      return this.db.transaction(async (tx) => {
        const found = await new PostgresMediaStore(this.db).existingIds(mediaIds, tx);
        if (mediaIds.some(id => !found.has(id))) {
          throw new ApiError(400, 'validation_failed', 'Файл логотипа больше недоступен.');
        }
        await this.forTransaction(tx).setSetting(key, value);
      });
    }
    await this.db.insert(settings).values({ key, locale: '', value }).onConflictDoUpdate({
      target: [settings.key, settings.locale], set: { value, updatedAt: new Date() },
    });
  }
  async deleteSetting(key: string) {
    await this.db.delete(settings).where(and(eq(settings.key, key), eq(settings.locale, '')));
  }
}
