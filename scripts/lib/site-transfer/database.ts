import { spawn } from 'node:child_process';
import { open } from 'node:fs/promises';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema } from '../../../packages/db/src/index.ts';

type Tool = 'pg_dump' | 'pg_restore';
type PgClient = ReturnType<typeof postgres>;

function runPgTool(tool: Tool, args: string[], env: NodeJS.ProcessEnv = process.env) {
  return new Promise<string>((resolve, reject) => {
    // Diagnostics can contain database contents or credentials. Report the failed operation instead.
    const child = spawn(tool, args, { env, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (output.length < 1024) output += chunk.slice(0, 1024 - output.length);
    });
    child.once('error', () => reject(new Error(`Could not start ${tool}; install PostgreSQL 17 client tools.`)));
    child.once('close', (status, signal) => {
      if (status === 0) resolve(output);
      else reject(new Error(`${tool} failed (${signal ?? `exit ${status}`}).`));
    });
  });
}

export async function assertPgTools(...tools: Tool[]) {
  for (const tool of tools) {
    const version = await runPgTool(tool, ['--version']);
    if (!/\(PostgreSQL\)\s+17(?:\.|\s|$)/.test(version)) throw new Error(`${tool} must be from PostgreSQL 17.`);
  }
}

function connectionEnv(url: string, options: PgClient['options']) {
  const parsed = new URL(url);
  const { host, port, user, database, ssl } = options;
  if (host.length !== 1) throw new Error('Site transfer requires a single PostgreSQL endpoint.');
  const sslMode = ssl === true || ssl === 'verify-full' || String(ssl) === 'true' ? 'verify-full'
    : ssl === 'allow' ? 'require'
      : ssl || 'disable';
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'DATABASE_URL' && !key.startsWith('PG'))),
    PGHOST: host[0],
    PGPORT: String(port[0]),
    PGUSER: user,
    PGDATABASE: database,
    PGPASSWORD: decodeURIComponent(parsed.password) || process.env.PGPASSWORD || '',
    PGSSLMODE: String(sslMode),
    PGSSLROOTCERT: sslMode === 'verify-full' ? 'system' : undefined,
    PGSSLNEGOTIATION: parsed.searchParams.get('sslnegotiation') ?? process.env.PGSSLNEGOTIATION,
    PGTARGETSESSIONATTRS: options.target_session_attrs ?? undefined,
    PGAPPNAME: 'zveno-site-transfer',
  };
}

export async function openTransferDatabase(url: string) {
  let connectionLost = false;
  const client = postgres(url, {
    max: 1, connect_timeout: 10, max_lifetime: null,
    onnotice: () => {},
    onclose: () => { connectionLost = true; },
  });
  try {
    const env = connectionEnv(url, client.options);
    const [server] = await client<{ version: number; schema: string | null }[]>`
      SELECT current_setting('server_version_num')::integer AS version, current_schema() AS schema
    `.catch(() => { throw new Error('Could not connect to PostgreSQL using DATABASE_URL.'); });
    if (!server || server.version < 170000 || server.version >= 180000) {
      throw new Error('Site transfer requires a PostgreSQL 17 server.');
    }
    if (server.schema !== 'public') throw new Error('Site transfer requires public as the PostgreSQL current schema.');
    return {
      client,
      db: drizzle(client, { schema }),
      version: server.version,
      env,
      assertConnection() {
        if (connectionLost) throw new Error('Lost the PostgreSQL connection holding the import lock.');
      },
      close: () => client.end({ timeout: 0 }),
    };
  } catch (error) {
    await client.end({ timeout: 0 });
    throw error;
  }
}

export async function acquireImportLock(client: PgClient) {
  const [result] = await client<{ acquired: boolean }[]>`
    SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtextextended('zveno:site-transfer', 0)) AS acquired
  `.catch(() => { throw new Error('Could not acquire the PostgreSQL import lock.'); });
  if (!result?.acquired) throw new Error('The destination PostgreSQL database is already locked by another site import.');
}

export async function readMigrations(client: PgClient) {
  const rows = await client<{ id: string }[]>`SELECT id FROM public._zveno_migrations`.catch(() => {
    throw new Error('Could not read the migration journal in the source public schema.');
  });
  return rows.map(({ id }) => id).sort();
}

export async function assertEmptyDatabase(client: PgClient) {
  const [target] = await client<{ empty: boolean; writable: boolean }[]>`
    SELECT NOT EXISTS (
      SELECT FROM pg_catalog.pg_namespace
       WHERE left(nspname, 3) <> 'pg_' AND nspname NOT IN ('public', 'information_schema')
      UNION ALL SELECT FROM pg_catalog.pg_depend
       WHERE refclassid = 'pg_catalog.pg_namespace'::regclass
         AND refobjid = pg_catalog.to_regnamespace('public')
      UNION ALL SELECT FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql'
      UNION ALL SELECT FROM pg_catalog.pg_largeobject_metadata
      UNION ALL SELECT FROM pg_catalog.pg_event_trigger
      UNION ALL SELECT FROM pg_catalog.pg_foreign_data_wrapper
      UNION ALL SELECT FROM pg_catalog.pg_foreign_server
      UNION ALL SELECT FROM pg_catalog.pg_publication
      UNION ALL SELECT FROM pg_catalog.pg_default_acl
      UNION ALL SELECT FROM pg_catalog.pg_am WHERE oid >= 16384
      UNION ALL SELECT FROM pg_catalog.pg_cast WHERE oid >= 16384
      UNION ALL SELECT FROM pg_catalog.pg_language WHERE oid >= 16384
      UNION ALL SELECT FROM pg_catalog.pg_transform WHERE oid >= 16384
      UNION ALL SELECT FROM pg_catalog.pg_subscription WHERE subdbid = (
        SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database()
      )
    ) AS empty,
    current_setting('transaction_read_only') = 'off'
      AND pg_catalog.has_database_privilege(current_database(), 'CREATE')
      AND pg_catalog.has_schema_privilege(pg_catalog.to_regnamespace('public'), 'USAGE')
      AND pg_catalog.has_schema_privilege(pg_catalog.to_regnamespace('public'), 'CREATE') AS writable
  `.catch(() => { throw new Error('Could not inspect the destination PostgreSQL database.'); });
  if (!target?.empty) throw new Error('Destination PostgreSQL database is not empty. Use a separate, unmigrated database.');
  if (!target.writable) throw new Error('Destination PostgreSQL database must be writable and allow schema creation.');
}

const connectionArgs = ['--no-password', '--dbname=connect_timeout=10'];
const restoreOptions = ['--exit-on-error', '--no-owner', '--no-acl'];
const ephemeralTables = ['sessions', 'site_user_sessions', 'login_attempts', 'request_rate_limits', 'form_submission_nonces'];

export async function dumpDatabase(path: string, env: NodeJS.ProcessEnv) {
  await (await open(path, 'wx', 0o600)).close();
  await runPgTool('pg_dump', [
    ...connectionArgs, '--format=custom', '--no-owner', '--no-acl',
    ...ephemeralTables.map((table) => `--exclude-table-data=public.${table}`),
    '--file', path,
  ], env);
}

export async function verifyDump(path: string) {
  // Rendering the archive reads the full data payload, including its compressed sections.
  await runPgTool('pg_restore', [...restoreOptions, '--file=/dev/null', path]);
}

export async function restoreDatabase(path: string, env: NodeJS.ProcessEnv) {
  await runPgTool('pg_restore', [...connectionArgs, ...restoreOptions, '--single-transaction', path], env);
}
