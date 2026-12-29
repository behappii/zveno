import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import type { Migration } from '@zveno/module-kit';
import type { Database } from './index.ts';
import { schema } from './schema.ts';

export type MigrationQueries = Pick<Database, 'execute' | 'select' | 'insert' | 'delete'>;
export type MigrationDatabase = {
  transaction<T>(action: (db: MigrationQueries) => Promise<T>): Promise<T>;
};

export type MigrationBackfill = {
  id: string;
  version: number;
  run(tx: MigrationQueries): Promise<void>;
  allowForce?: boolean;
};

type MigrationHook = (db: MigrationDatabase) => Promise<void>;
type MigrationOptions = {
  backfills: readonly MigrationBackfill[];
  forceBackfill?: string;
  before?: MigrationHook;
  after?: MigrationHook;
};

const versionSuffix = /-v([1-9]\d*)$/;

function planBackfills(migrations: readonly Migration[], { backfills, forceBackfill }: MigrationOptions) {
  const versions = new Map<string, number>();
  const steps = backfills.map(task => {
    const { id, version } = task;
    if (typeof id !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(id)) {
      throw new Error(`Invalid backfill ID: ${id}`);
    }
    if (!Number.isSafeInteger(version) || version < 1) throw new Error(`Invalid backfill version for ${id}`);
    if (versions.has(id)) throw new Error(`Duplicate backfill: ${id}`);
    versions.set(id, version);
    const forced = id === forceBackfill;
    if (forced && task.allowForce !== true) throw new Error(`Forcing backfill ${id} is not allowed.`);
    return { task, marker: `${id}-v${version}`, forced };
  });
  if (forceBackfill !== undefined && !versions.has(forceBackfill)) throw new Error(`Unknown backfill: ${forceBackfill}`);
  // Earlier versions remain in the journal even after a backfill is upgraded.
  for (const { id } of migrations) {
    if (versions.has(id) || versions.has(id.replace(versionSuffix, ''))) {
      throw new Error(`Backfill conflicts with SQL migration: ${id}`);
    }
  }
  return { steps, versions };
}

/** Run the same preflight for source inventory, adoption and execution without opening a connection. */
export function assertMigrationPlan(migrations: readonly Migration[], backfills: readonly MigrationBackfill[]) {
  planBackfills(migrations, { backfills });
}

function assertBackfillVersions(appliedIds: ReadonlySet<string>, versions: ReadonlyMap<string, number>) {
  if (!versions.size) return;
  for (const marker of appliedIds) {
    const suffix = versionSuffix.exec(marker);
    if (!suffix) continue;
    const id = marker.slice(0, suffix.index);
    const version = versions.get(id);
    if (version !== undefined && Number(suffix[1]) > version) {
      throw new Error(`Cannot downgrade backfill ${id} to v${version}. Version ${suffix[1]} is already applied.`);
    }
  }
}

export async function runMigrations(
  migrations: readonly Migration[],
  url = process.env.DATABASE_URL ?? 'postgres://zveno@127.0.0.1:5432/zveno',
  options: MigrationOptions | MigrationHook = { backfills: [] },
) {
  const config = typeof options === 'function' ? { backfills: [], after: options } : options;
  const { steps, versions } = planBackfills(migrations, config);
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

    // Deployment removes old default grants before creating even the journal.
    await config.before?.({ transaction });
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
    assertBackfillVersions(appliedIds, versions);

    for (const migration of migrations) {
      if (appliedIds.has(migration.id)) continue;
      const source = await readFile(migration.path, 'utf8');
      await transaction(async (tx) => {
        await tx.execute(sql.raw(source));
        await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES (${migration.id})`);
      });
    }
    for (const { task, marker, forced } of steps) {
      const completed = appliedIds.has(marker);
      if (completed && !forced) continue;
      await transaction(async (tx) => {
        await task.run(tx);
        if (!completed) await tx.execute(sql`INSERT INTO _zveno_migrations (id) VALUES (${marker})`);
      });
    }
    await config.after?.({ transaction });
  } catch (error) {
    if (error instanceof DrizzleQueryError && error.cause) throw error.cause;
    throw error;
  } finally {
    if (!connectionLost) release?.();
    // The driver can retain a pending query after the server closes its socket.
    await client.end({ timeout: 0 });
  }
}
