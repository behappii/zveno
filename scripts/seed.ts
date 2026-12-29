import { createDb, findUserByEmail, users } from '@zveno/db';
import { MIN_PASSWORD_LENGTH } from '@zveno/kernel/auth/passwords';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { prepareModuleSeed } from './lib/maintenance.ts';
import { seedSettings } from './lib/seed-settings.ts';
import { defaultSeedUsers, seedUsers } from './lib/seed-users.ts';

async function seedSite() {
  if (process.env.NODE_ENV === 'production') throw new Error('Demo seed is unavailable with NODE_ENV=production.');
  const seedPassword = process.env.DEV_SEED_PASSWORD || null;
  if (seedPassword && seedPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error('DEV_SEED_PASSWORD must be at least ' + MIN_PASSWORD_LENGTH + ' characters.');
  }

  const { sourceSite } = await import('./lib/site-source.ts');
  const siteConfig = await sourceSite((await import('../site.config.ts')).siteConfig);
  const seedModules = prepareModuleSeed(siteConfig);
  const connection = createDb(readRuntimeEnv().databaseUrl);
  const { db } = connection;
  try {
    const email = 'dev@zveno.local';
    await db.insert(users).values({ email, passwordHash: null, role: 'admin' }).onConflictDoNothing();
    const author = await findUserByEmail(db, email);
    if (!author) throw new Error('Development user was not created');

    const result = await seedUsers(db, defaultSeedUsers, seedPassword);
    console.log(seedPassword
      ? `Seed users: created ${result.created}, password set ${result.passwordSet}, unchanged ${result.unchanged}.`
      : `Seed users: created ${result.created} without password; existing passwords kept. Set DEV_SEED_PASSWORD to log in.`);

    await seedSettings(db, siteConfig.locales, siteConfig.name);
    const messages = await seedModules(db, author.id);
    for (const message of messages) console.log(message);
  } finally {
    await connection.close();
  }
}

if (import.meta.main) await seedSite();
