import { resolve } from 'node:path';
import { createDb } from '../../packages/db/src/index.ts';
import { runMigrations } from '../../packages/db/src/migrate.ts';
import { readRuntimeEnv } from '../../packages/kernel/src/env.ts';
import { createApp } from '../../packages/kernel/src/index.ts';
import { ModuleRegistry } from '../../packages/module-kit/src/registry.ts';

const databaseUrl = process.env.BUILDER_DATABASE_URL;
if (!databaseUrl) throw new Error('Для примера задайте отдельную БД в BUILDER_DATABASE_URL.');
const { siteConfig } = await import('./site.config.ts');
const root = resolve(import.meta.dirname, '../..');
const output = resolve(root, 'dist/examples/real-estate');
const command = process.argv[2] ?? 'start';

if (command === 'migrate') {
  const { modules } = new ModuleRegistry(siteConfig.modules);
  await runMigrations([...siteConfig.coreMigrations, ...modules.flatMap((m) => m.migrations ?? [])], databaseUrl);
  console.log('База примера готова.');
} else if (command === 'start') {
  const env = readRuntimeEnv({
    DATABASE_URL: databaseUrl,
    HOST: '127.0.0.1',
    PORT: process.env.BUILDER_PORT ?? '3100',
    UPLOADS_DIR: resolve(root, 'uploads/real-estate'),
  });
  const { app } = await createApp(siteConfig, {
    database: createDb(databaseUrl),
    env,
    storageEnv: env.storage,
    themes: { root: resolve(output, 'themes') },
    adminDir: resolve(output, 'admin'),
    islandsDir: resolve(output, 'islands'),
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => { void app.close(); });
  }
  await app.listen({ host: env.host, port: env.port });
  console.log('Откройте ' + env.publicOrigin + '/admin');
} else {
  throw new Error('Использование: bun examples/real-estate/dev.ts [migrate|start]');
}
