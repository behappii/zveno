import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';

type Transaction = Pick<Database, 'execute'>;
const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
const owner = z.string().regex(/^(?:module|plugin)\/[a-z][a-z0-9-]{0,63}$/);
const policySchema = z.strictObject({
  formatVersion: z.literal(1),
  packageKey: owner,
  sources: z.array(z.strictObject({
    table: identifier,
    columns: z.array(identifier).min(1).max(64),
  })).max(128),
});
export type MediaPolicy = z.infer<typeof policySchema>;

/** Only for independently approved operator data pinned to the release. */
export function parseMediaPolicy(input: unknown): MediaPolicy {
  const policy = policySchema.parse(input);
  const tables = new Set<string>();
  for (const { table, columns } of policy.sources) {
    if (tables.has(table) || new Set(columns).size !== columns.length) throw new Error('Duplicate media source');
    tables.add(table);
  }
  return policy;
}

// Require an actual transaction. A READ COMMITTED statement after the table
// lock must see any writer that committed while the operator was waiting.
async function lockGuards(tx: Transaction) {
  await tx.execute(sql`LOCK TABLE extension_media_guards IN SHARE ROW EXCLUSIVE MODE`);
  const [scope] = await tx.execute<{ schema: string; isolation: string }>(sql`
    SELECT current_schema() AS schema, current_setting('transaction_isolation') AS isolation
  `);
  if (scope.isolation !== 'read committed') throw new Error('Media retention requires READ COMMITTED');
  return sql.identifier(scope.schema);
}

// Format 1 covers all JSONB documents of an owner. A new column, missing
// revision table or unsupported JSON storage requires a fresh approval.
async function checkCoverage(tx: Transaction, policy: MediaPolicy) {
  const rows = await tx.execute<{ name: string; supported: boolean; scheduled: boolean; columns: string[] }>(sql`
    SELECT d.table_name AS name,
      c.relkind = 'r' AND NOT c.relrowsecurity AND NOT c.relispartition
        AND jsonb_array_length(p.policy -> 'tables') = count(*) OVER ()
        AND (p.policy -> 'tables') ? d.table_name
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_inherits WHERE c.oid IN (inhparent, inhrelid))
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_constraint
          WHERE conrelid = c.oid AND contype = 'f' AND confrelid = 'media'::regclass)
        -- Only built-in base types. A domain or composite (including arrays
        -- of custom types) could otherwise hide a JSONB document from the scan.
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_attribute a
          JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND (t.typnamespace <> 'pg_catalog'::regnamespace OR t.typtype <> 'b'
              OR t.oid IN ('json'::regtype, 'json[]'::regtype, 'jsonb[]'::regtype))) AS supported,
      EXISTS (SELECT FROM jsonb_array_elements(p.policy -> 'retention') rule
        WHERE rule ->> 'table' = d.table_name) AS scheduled,
      ARRAY(SELECT a.attname::text FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = c.oid AND NOT a.attisdropped AND a.atttypid = 'jsonb'::regtype) AS columns
    FROM extension_data_tables d JOIN extension_data_policies p USING (package_key)
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace = current_schema()::regnamespace AND c.relname = d.table_name
    WHERE d.package_key = ${policy.packageKey}
  `);
  const expected = new Set(policy.sources.flatMap(({ table, columns }) => columns.map(name => table + '.' + name)));
  for (const row of rows) {
    if (!row.supported || (row.scheduled && row.columns.length)
      || row.columns.some(column => !expected.delete(row.name + '.' + column))) {
      throw new Error('Incomplete media coverage for ' + row.name);
    }
  }
  if (!rows.length || expected.size) throw new Error('Missing or unowned media sources');
}

/** Run under the operator's release lock, in the same transaction as disabling. */
export async function retainMedia(tx: Transaction, key: string, input: MediaPolicy) {
  const policy = parseMediaPolicy(input);
  if (policy.packageKey !== key) throw new Error('Media policy owner mismatch');
  const schema = await lockGuards(tx);
  await checkCoverage(tx, policy);
  for (const { table, columns } of policy.sources) {
    const target = sql`${schema}.${sql.identifier(table)}`;
    await tx.execute(sql`INSERT INTO extension_media_guards (package_key, table_name) VALUES (${key}, ${table})`);
    // CREATE TRIGGER takes SHARE ROW EXCLUSIVE until commit. Earlier writers
    // finish before the scan, later ones see the guard even with stale code.
    await tx.execute(sql`
      CREATE TRIGGER extension_guard_retained_media BEFORE INSERT OR UPDATE OR DELETE ON ${target}
      FOR EACH ROW EXECUTE FUNCTION ${schema}.extension_guard_retained_media()
    `);
    // Inspect even unknown block versions, nested groups and old revisions.
    // Invalid IDs violate NOT NULL or the media FK, aborting the transition.
    const documents = sql.join(columns.map(column => sql.identifier(column)), sql`, `);
    await tx.execute(sql`
      INSERT INTO extension_retained_media (package_key, media_id)
      SELECT DISTINCT ${key}, CASE WHEN jsonb_typeof(refs.ref) = 'number' AND refs.ref::numeric > 0
        AND refs.ref::numeric = trunc(refs.ref::numeric) THEN refs.ref::integer END
      FROM ONLY ${target}
      CROSS JOIN LATERAL jsonb_path_query(jsonb_build_array(${documents}),
        'strict $.** ? (@.type() == "object").keyvalue() ? (@.key == "mediaId" || @.key == "imageMediaId").value'
      ) AS refs(ref)
      WHERE refs.ref <> 'null'::jsonb
      ON CONFLICT (media_id, package_key) DO NOTHING
    `);
  }
}

/** Only when reactivating a compatible version or purging the corresponding data. */
export async function releaseMedia(tx: Transaction, key: string) {
  owner.parse(key);
  const schema = await lockGuards(tx);
  const guards = await tx.execute<{ table_name: string }>(sql`
    DELETE FROM extension_media_guards WHERE package_key = ${key} RETURNING table_name
  `);
  for (const { table_name } of guards) {
    await tx.execute(sql`DROP TRIGGER extension_guard_retained_media ON ${schema}.${sql.identifier(table_name)}`);
  }
  await tx.execute(sql`DELETE FROM extension_retained_media WHERE package_key = ${key}`);
}
