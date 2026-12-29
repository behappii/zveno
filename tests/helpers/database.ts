import { randomUUID } from 'node:crypto';
import type { TestContext } from 'node:test';
import postgres from 'postgres';
import { createDb } from '../../packages/db/src/index.ts';
import { coreMigrations } from '../../packages/db/src/core-migrations.ts';
import { runMigrations } from '../../packages/db/src/migrate.ts';

export type TestDatabaseEnv = 'TEST_DATABASE_URL' | 'TEST_DATABASE_URL_SECOND';
export type Cleanup = { after(fn: () => void | Promise<void>): void };

export async function testSchema(
  t: Cleanup,
  prefix: 'zveno_test' | 'zveno_dev' = 'zveno_test',
  database: TestDatabaseEnv = 'TEST_DATABASE_URL',
) {
  const raw = process.env[database];
  const target = raw && URL.canParse(raw) ? new URL(raw) : null;
  if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) || !target.hostname || target.pathname.length < 2) {
    throw new Error(`Specify ${database} for a separate PostgreSQL database with permission to create schemas.`);
  }
  const schema = `${prefix}_${randomUUID().replaceAll('-', '')}`;
  for (const key of [...target.searchParams.keys()]) {
    if (['options', 'search_path'].includes(key.toLowerCase())) target.searchParams.delete(key);
  }
  target.searchParams.set('search_path', schema);
  const url = target.href;
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const connections: ReturnType<typeof createDb>[] = [];
  let created = false;
  t.after(async () => {
    try {
      await Promise.all(connections.map((connection) => connection.close()));
    } finally {
      try {
        if (created) await client`DROP SCHEMA ${client(schema)} CASCADE`;
      } finally {
        await client.end({ timeout: 1 });
      }
    }
  });
  await client`CREATE SCHEMA ${client(schema)}`;
  created = true;
  const [scope] = await client`SELECT current_schema() AS name`;
  if (scope.name !== schema) throw new Error('PostgreSQL did not select the temporary test schema.');
  function connect() {
    const connection = createDb(url);
    connections.push(connection);
    return connection.db;
  }
  return { schema, url, client, connect };
}

export async function testDatabase(t: TestContext) {
  const fixture = await testSchema(t);
  await runMigrations(coreMigrations, fixture.url);
  return fixture.connect();
}
