import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { schema } from './schema.ts';

export * from './schema.ts';
export { schema };

export type Database = ReturnType<typeof createDb>['db'];

export function createDb(
  url = process.env.DATABASE_URL ?? 'postgres://zveno@127.0.0.1:5432/zveno',
) {
  // PostgreSQL notices can carry SQL values and bypass the application logger.
  const client = postgres(url, { onnotice() {} });
  return {
    db: drizzle(client, { schema }),
    close: () => client.end(),
  };
}
export * from './users.ts';
