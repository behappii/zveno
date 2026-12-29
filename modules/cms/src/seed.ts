import type { Database } from '@zveno/db';
import { createEntrySeedSchema } from './content-types.ts';
import type { CmsContentProfile } from './entry-extension.ts';
import { starterContent } from './starter-content.ts';
import { seedEntries } from './seed-entries.ts';

const fixtureDates: Record<string, string> = {
  'chto-takoe-terminy': '2026-11-04',
  'zveno-0-1': '2026-10-06',
  'write-module': '2026-10-02',
  'theme-setup': '2026-09-28',
  'content-as-blocks': '2026-09-25',
};

export async function seedCms(db: Database, profile: CmsContentProfile, authorId: number) {
  const schema = createEntrySeedSchema(profile.types, profile.locales);
  const fixtures = starterContent(profile.defaultLocale).map(entry => {
    const parsed = schema.safeParse(entry);
    if (!parsed.success) throw new Error(`Invalid seed entry ${entry.slug}: ${parsed.error.message}`);
    return parsed.data;
  });
  const result = await seedEntries(db, fixtures, {
    authorId,
    defaultLocale: profile.defaultLocale,
    routes: profile.types,
    publishedAt: entry => new Date(`${fixtureDates[entry.slug] ?? '2026-10-06'}T12:00:00Z`),
  });
  return `Seed entries: inserted ${result.inserted}, left untouched ${result.untouched}. `
    + 'Missing demo entries are restored; existing ones are never changed.';
}
