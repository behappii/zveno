import { locales } from '../cms.config.ts';
import { seedSettings } from './lib/seed-settings.ts';
import postgres from 'postgres';
import { publicFixtures as entries } from '../modules/cms/src/public-fixtures.ts';
import { entrySeedSchema } from '../cms.config.ts';
import { createDb } from '../packages/db/src/index.ts';
import { seedEntries, type SeedEntry } from './lib/seed-entries.ts';
import { seedUsers, defaultSeedUsers } from './lib/seed-users.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';

const url = readRuntimeEnv().databaseUrl;
const sql = postgres(url);
const [developmentUser] = await sql<{ id: number }[]>`
  INSERT INTO users (email, password_hash, role)
  VALUES ('dev@zveno.local', NULL, 'admin')
  ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role
  RETURNING id
`;
if (!developmentUser) throw new Error('Development user was not created');

const seedPassword = process.env.DEV_SEED_PASSWORD || null;
const seedConnection = createDb(url);
const seedResult = await seedUsers(seedConnection.db, defaultSeedUsers, seedPassword);
console.log(seedPassword
  ? `Seed users: created ${seedResult.created}, password set ${seedResult.passwordSet}, unchanged ${seedResult.unchanged}.`
  : `Seed users: created ${seedResult.created} without password; existing passwords kept. Set DEV_SEED_PASSWORD to log in.`);

const fixtureDates: Record<string, string> = {
  'chto-takoe-terminy': '2026-11-04',
  'zveno-0-1': '2026-10-06',
  'write-module': '2026-10-02',
  'theme-setup': '2026-09-28',
  'content-as-blocks': '2026-09-25',
};

for (const entry of entries) {
  const parsed = entrySeedSchema.safeParse(entry);
  if (!parsed.success) {
    throw new Error(`Invalid seed entry ${entry.slug}: ${parsed.error.message}`);
  }
}
const entryResult = await seedEntries(seedConnection.db, entries as SeedEntry[], {
  authorId: developmentUser.id,
  publishedAt: (entry) => new Date(`${fixtureDates[entry.slug] ?? '2026-10-06'}T12:00:00Z`),
});

await seedSettings(seedConnection.db, locales);

await sql.end();
await seedConnection.close();
console.log(
  `Seed entries: inserted ${entryResult.inserted}, left untouched ${entryResult.untouched}. `
  + 'Missing demo entries are restored; existing ones are never changed.',
);
