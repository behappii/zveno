import { settings, type Database } from '../../packages/db/src/index.ts';
export async function seedSettings(db: Database, locales: readonly string[], name: string) {
  const taglines: Record<string, string> = { ru: 'Модульный конструктор сайтов', en: 'Modular site builder' };
  for (const locale of locales) {
    await db.insert(settings).values({ key: 'site.name', locale, value: name }).onConflictDoNothing();
    if (taglines[locale]) await db.insert(settings).values({ key: 'site.tagline', locale, value: taglines[locale] }).onConflictDoNothing();
  }
}
