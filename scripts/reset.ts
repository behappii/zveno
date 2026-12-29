import postgres from 'postgres';

if (process.env.NODE_ENV !== 'development') throw new Error('db:reset requires NODE_ENV=development.');
const raw = process.env.DEV_DATABASE_URL;
const target = raw && URL.canParse(raw) ? new URL(raw) : null;
if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) || !target.hostname || target.pathname.length < 2) {
  throw new Error('Set DEV_DATABASE_URL to a dedicated development database and schema.');
}
const schema = target.searchParams.get('search_path');
const scopeKeys = [...target.searchParams.keys()].filter((key) => ['search_path', 'options'].includes(key.toLowerCase()));
if (!schema || !/^zveno_dev_[a-z0-9_]{1,53}$/.test(schema) || scopeKeys.length !== 1) {
  throw new Error('DEV_DATABASE_URL must have a single search_path=zveno_dev_<name> and no options.');
}
const args = process.argv.slice(2);
if (args.length !== 1 || args[0] !== `--confirm=${schema}`) {
  throw new Error(`To drop all tables in this development schema, pass --confirm=${schema}`);
}

const sql = postgres(target.href, { max: 1 });
try {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zveno:migrations:' || ${schema}, 0))`;
    const [scope] = await tx`SELECT current_schema() AS name`;
    if (scope.name !== schema) throw new Error('PostgreSQL did not select the confirmed development schema.');
    const tables = await tx<{ tablename: string; partitioned: boolean }[]>`
      SELECT c.relname AS tablename, (c.relkind = 'p' OR c.relispartition) AS partitioned
      FROM pg_catalog.pg_class AS c
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = ${schema} AND (c.relkind IN ('r', 'p') OR c.relispartition)
    `;
    // RESTRICT still drops a partitioned table's children, including those in other schemas.
    if (tables.some(({ partitioned }) => partitioned)) {
      throw new Error('Cannot reset a schema with partitioned tables or partitions.');
    }
    // Postgres.js interprets dots as separators between parts of a qualified identifier.
    if (tables.some(({ tablename }) => tablename.includes('.'))) throw new Error('Unsupported table name in development schema.');
    const names = tables.map(({ tablename }) => `${schema}.${tablename}`);
    // The operator owns this projection. Drop it first, without cascading
    // into any view that another schema has built on it.
    if (names.includes(`${schema}.extension_request_results`)) {
      await tx`DROP VIEW IF EXISTS ${tx(`${schema}.extension_operation_status`)} RESTRICT`;
    }
    // Drop related tables together. Dependencies outside this set must abort the reset.
    if (names.length) await tx`DROP TABLE ${tx(names)} RESTRICT`;
    // Dropping tables also removes their triggers but leaves the functions.
    // Limit this to known core objects in the confirmed development schema.
    for (const [table, fn] of [
      ['extension_site', 'extension_change_owner'],
      ['extension_media_guards', 'extension_guard_retained_media'],
    ]) {
      if (names.includes(`${schema}.${table}`)) {
        await tx`DROP FUNCTION IF EXISTS ${tx(`${schema}.${fn}`)}() RESTRICT`;
      }
    }
  });
  console.log(`Reset development tables in ${schema}.`);
} finally {
  await sql.end();
}
