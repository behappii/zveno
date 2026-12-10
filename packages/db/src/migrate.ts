import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { Migration } from '../../module-kit/src/index.ts';
import type { Database } from './index.ts';
import { schema } from './schema.ts';

type MigrationQueries = Pick<Database, 'execute' | 'select' | 'insert' | 'delete'>;
export type MigrationDatabase = {
  transaction<T>(action: (db: MigrationQueries) => Promise<T>): Promise<T>;
};

export async function runMigrations(
  migrations: readonly Migration[],
  url = process.env.DATABASE_URL ?? 'postgres://zveno:zveno@127.0.0.1:5432/zveno',
  backfill?: (db: MigrationDatabase) => Promise<void>,
) {
  let connectionLost = false;
  const client = postgres(url, {
    max: 1, idle_timeout: undefined, max_lifetime: null,
    onclose() { connectionLost = true; },
  });
  const token = randomUUID();
  let release: (() => void) | undefined;
  try {
    const connection = await client.reserve();
    release = connection.release;
    const unsafe = connection.unsafe;
    function assertConnection() {
      if (connectionLost) throw new Error('Lost the PostgreSQL migration lock.');
    }

    // Drizzle uses the reserved session for queries. Postgres.js does not attach
    // begin() to reserved connections, so manage their transactions explicitly.
    const guardedUnsafe: typeof unsafe = (...args) => {
      assertConnection();
      return unsafe(...args);
    };
    const db = drizzle(Object.assign(connection, { options: client.options, unsafe: guardedUnsafe }), { schema });
    const transaction: MigrationDatabase['transaction'] = async (action) => {
      assertConnection();
      await connection`BEGIN`;
      try {
        const [session] = await connection<{ token: string | null }[]>`
          SELECT current_setting('zveno.migration_session', true) AS token
        `;
        if (session?.token !== token) throw new Error('Lost the PostgreSQL migration lock.');
        const result = await action(db);
        assertConnection();
        await connection`COMMIT`;
        return result;
      } catch (error) {
        if (!connectionLost) await connection`ROLLBACK`;
        throw error;
      }
    };

    const locked = await connection`
      SELECT pg_advisory_lock(hashtextextended('zveno:migrations:' || target.name, 0)),
             set_config('zveno.migration_session', ${token}, false)
      FROM (SELECT current_schema() AS name) AS target
      WHERE target.name IS NOT NULL
    `;
    if (locked.length === 0) throw new Error('No target schema in the PostgreSQL search path.');

    const applied = await transaction(async (tx) => {
      await tx.execute(sql`
        CREATE TABLE IF NOT EXISTS _zveno_migrations (
          id text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      return tx.execute<{ id: string }>(sql`SELECT id FROM _zveno_migrations`);
    });
    const appliedIds = new Set(applied.map((migration) => migration.id));

    for (const migration of migrations) {
      if (appliedIds.has(migration.id)) continue;
      const source = await readFile(migration.path, 'utf8');
      await transaction(async (tx) => {
        await tx.execute(sql.raw(source));
        await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES (${migration.id})`);
      });
    }
    await backfill?.({ transaction });
  } catch (error) {
    if (error instanceof DrizzleQueryError && error.cause) throw error.cause;
    throw error;
  } finally {
    if (!connectionLost) release?.();
    // The driver can retain a pending query after the server closes its socket.
    await client.end({ timeout: 0 });
  }
}
