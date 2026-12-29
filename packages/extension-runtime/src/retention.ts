import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getTableName, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema } from '@zveno/db';
import { lockRelease, type ReleaseTransaction } from './registry.ts';

const coreTables = new Set<string>(Object.values(schema).map(table => getTableName(table)));
const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/);
const ownerTable = identifier.refine(name => !coreTables.has(name) && !/^(?:extension|pg|zveno)_/.test(name));
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const dataPolicy = z.strictObject({
  key: z.string().regex(/^(?:module|plugin)\/[a-z][a-z0-9-]{0,63}$/),
  // This is the approved DELETE order, including parents in reciprocal FK pairs.
  tables: z.array(ownerTable).min(1).max(128),
  // Both lists determine lock order and must match concurrent writers.
  retention: z.array(z.strictObject({
    table: ownerTable,
    column: identifier,
    rule: z.enum(['90-days', 'expire']),
  })).max(128),
});
export type DataPolicy = z.infer<typeof dataPolicy>;

export function parseDataPolicy(input: unknown): DataPolicy {
  const policy = dataPolicy.parse(input);
  const tables = new Set(policy.tables);
  if (tables.size !== policy.tables.length || policy.retention.some(rule => !tables.delete(rule.table))) {
    throw new Error('Duplicate or unowned data policy table');
  }
  return policy;
}

/** Only the operator may supply the independently approved policy for an exact release. */
export async function registerDataPolicy(tx: ReleaseTransaction, key: string, sha256: string, input: DataPolicy) {
  const policy = parseDataPolicy(input);
  if (policy.key !== key) throw new Error('Data policy owner mismatch');
  digest.parse(sha256);
  const [stored] = await tx.execute<{ policy: string }>(sql`
    SELECT policy::text FROM extension_data_policies WHERE package_key = ${key} FOR UPDATE
  `);
  if (stored) {
    if (!isDeepStrictEqual(parseDataPolicy(JSON.parse(stored.policy)), policy)) {
      throw new Error('Incompatible retained data policy');
    }
    await tx.execute(sql`
      UPDATE extension_data_policies SET sha256 = ${sha256}, revision = gen_random_uuid()
      WHERE package_key = ${key} AND sha256 <> ${sha256}
    `);
  } else {
    await tx.execute(sql`
      INSERT INTO extension_data_policies (package_key, sha256, policy)
      VALUES (${key}, ${sha256}, ${JSON.stringify(policy)}::jsonb)
    `);
    for (const table of policy.tables) {
      await tx.execute(sql`INSERT INTO extension_data_tables (table_name, package_key) VALUES (${table}, ${key})`);
    }
  }
  await requireDataPolicy(tx, key, sha256);
}

async function loadPolicy(tx: ReleaseTransaction, key: string) {
  const [row] = await tx.execute<{ policy: string; sha256: string; revision: string; schema: string }>(sql`
    SELECT policy::text, sha256, revision, current_schema() AS schema FROM extension_data_policies WHERE package_key = ${key}
  `);
  if (!row) throw new Error('Missing retained data policy');
  const policy = parseDataPolicy(JSON.parse(row.policy));
  const owned = await tx.execute<{ table_name: string }>(sql`
    SELECT table_name FROM extension_data_tables WHERE package_key = ${key}
  `);
  if (policy.key !== key || owned.length !== policy.tables.length || owned.some(t => !policy.tables.includes(t.table_name))) {
    throw new Error('Inconsistent retained data ownership');
  }
  return { ...row, policy };
}

type PolicyState = Awaited<ReturnType<typeof loadPolicy>>;

// A snapshot taken before the table lock could miss a writer that just committed.
async function requireReadCommitted(tx: ReleaseTransaction) {
  const [row] = await tx.execute<{ isolation: string }>(sql`SELECT current_setting('transaction_isolation') AS isolation`);
  if (row.isolation !== 'read committed') throw new Error('Deleting retained data requires READ COMMITTED');
}

// Inspect after locking. A relation with local triggers, rewrite rules, hidden
// rows, or children is outside the operator's declarative deletion model.
async function inspectTable(tx: ReleaseTransaction, state: PolicyState, name: string, write: boolean) {
  const { schema, policy } = state;
  const table = sql`${sql.identifier(schema)}.${sql.identifier(name)}`;
  const lock = write ? sql`SHARE ROW EXCLUSIVE` : sql`ACCESS SHARE`;
  await tx.execute(sql`LOCK TABLE ONLY ${table} IN ${lock} MODE`);
  const retention = policy.retention.find(rule => rule.table === name);
  const [relation] = await tx.execute<{ oid: string }>(sql`
    SELECT t.oid::text
    FROM pg_catalog.pg_class t
    WHERE t.relnamespace = current_schema()::regnamespace AND t.relname = ${name}
      AND t.relkind = 'r' AND t.relpersistence = 'p' AND NOT t.relrowsecurity AND NOT t.relhasrules
      AND NOT EXISTS (SELECT FROM pg_catalog.pg_inherits WHERE t.oid IN (inhparent, inhrelid))
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_proc f ON f.oid = g.tgfoid
        WHERE g.tgrelid = t.oid AND NOT g.tgisinternal AND NOT (
          ${!write && !retention} AND g.tgname = 'extension_guard_retained_media'
          AND f.pronamespace = t.relnamespace AND f.proname = 'extension_guard_retained_media'
        )
      )
      AND (${!retention} OR EXISTS (
        SELECT FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = t.oid AND a.attname = ${retention?.column ?? ''} AND NOT a.attisdropped
          AND a.attnotnull AND a.atttypid = 'pg_catalog.timestamptz'::regtype
      ))
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_constraint fk JOIN pg_catalog.pg_class child ON child.oid = fk.conrelid
        LEFT JOIN extension_data_tables owned ON owned.table_name = child.relname AND owned.package_key = ${policy.key}
        WHERE fk.contype = 'f' AND fk.confrelid = t.oid
          AND (${!!retention} OR child.relnamespace <> t.relnamespace OR owned.table_name IS NULL)
      )
  `);
  if (!relation) throw new Error('Unsafe or incompatible retained table: ' + name);
  return { table, oid: relation.oid };
}

export async function requireDataPolicy(tx: ReleaseTransaction, key: string, sha256: string) {
  const state = await loadPolicy(tx, key);
  if (state.sha256 !== sha256) throw new Error('Retained data policy release mismatch');
  for (const table of state.policy.tables) await inspectTable(tx, state, table, false);
  return state.policy;
}

/** Runs with operator privileges even after both the package and its files are gone. */
export async function runDataRetention(tx: ReleaseTransaction, options: { apply: boolean; now?: Date }) {
  const { apply, now } = z.strictObject({ apply: z.boolean(), now: z.date().optional() }).parse(options);
  if (apply) await requireReadCommitted(tx);
  const results: { key: string; table: string; cutoff: string; matched: number; deleted: number; dryRun: boolean }[] = [];
  const owners = await tx.execute<{ key: string; clock_ms: string }>(sql`
    SELECT package_key AS key, floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint AS clock_ms
    FROM extension_data_policies ORDER BY package_key
  `);
  for (const { key, clock_ms } of owners) {
    // Reservations are issued by PostgreSQL. Even an explicit cutoff cannot run ahead of that clock.
    const asOf = Math.min(now?.getTime() ?? Infinity, Number(clock_ms));
    const state = await loadPolicy(tx, key);
    for (const rule of state.policy.retention) {
      const { table } = await inspectTable(tx, state, rule.table, apply);
      const cutoff = new Date(asOf - (rule.rule === 'expire' ? 0 : 90 * 86_400_000)).toISOString();
      const older = rule.rule === 'expire' ? sql`<=` : sql`<`;
      const where = sql`WHERE ${sql.identifier(rule.column)} ${older} ${cutoff}::timestamptz`;
      const [row] = await tx.execute<{ count: string }>(apply
        ? sql`WITH removed AS (DELETE FROM ONLY ${table} ${where} RETURNING 1) SELECT count(*) FROM removed`
        : sql`SELECT count(*) FROM ONLY ${table} ${where}`);
      const matched = Number(row.count);
      results.push({ key, table: rule.table, cutoff, matched, deleted: apply ? matched : 0, dryRun: !apply });
    }
  }
  return results;
}

const purgeApproval = z.strictObject({
  ownerId: z.number().int().positive(),
  expectedEpoch: z.uuid(),
  backupRef: z.union([digest, z.uuid()]),
  confirmation: digest,
});
type Approval = z.infer<typeof purgeApproval>;

async function inventory(tx: ReleaseTransaction, key: string, approval?: Approval) {
  const [active] = await tx.execute<{ generation_id: string }>(sql`SELECT generation_id FROM extension_active`);
  if (!active) throw new Error('Missing active generation');
  if (approval) await lockRelease(tx, active.generation_id);
  const [owner] = await tx.execute<{ site_id: string; owner_id: number | null; epoch: string }>(sql`
    SELECT site_id, owner_id, epoch FROM extension_site ${approval ? sql`FOR SHARE` : sql.empty()}
  `);
  if (!owner?.owner_id || (approval && (owner.owner_id !== approval.ownerId || owner.epoch !== approval.expectedEpoch))) {
    throw new Error('Site owner authorization expired');
  }
  const state = await loadPolicy(tx, key);
  const packages = await tx.execute<{ key: string; enabled: boolean; sha256: string; dependent: boolean | null }>(sql`
    SELECT p.package_key AS key, p.enabled, v.sha256,
      CASE WHEN jsonb_typeof(v.manifest -> 'dependencies') = 'object'
        THEN (v.manifest -> 'dependencies') ? ${key} END AS dependent
    FROM extension_packages p JOIN extension_versions v USING (package_key, version)
    WHERE p.generation_id = ${active.generation_id} ORDER BY p.package_key
  `);
  const current = packages.find(pkg => pkg.key === key);
  if (current?.enabled) throw new Error('Cannot purge an enabled package');
  const known = current ? current.sha256 === state.sha256 : (await tx.execute(sql`
    SELECT 1 FROM extension_versions WHERE package_key = ${key} AND sha256 = ${state.sha256} LIMIT 1
  `)).length > 0;
  if (!known) throw new Error('Retained data policy release mismatch');
  if (packages.some(pkg => pkg.enabled && pkg.dependent === null)) throw new Error('Unknown package dependencies');
  const dependents = packages.filter(pkg => pkg.enabled && pkg.dependent).map(pkg => pkg.key);
  const tables = [];
  const targets = [];
  const versions = [];
  for (const name of state.policy.tables) {
    const { table, oid } = await inspectTable(tx, state, name, !!approval);
    // Check changes even when counts stay constant, without reading payloads or
    // materialising a potentially unbounded list of identifiers.
    const [row] = await tx.execute<{ count: string; version: string | null }>(sql`
      SELECT count(*), bit_xor(hashtextextended(xmin::text || ':' || ctid::text, 0))::text AS version
      FROM ONLY ${table}
    `);
    tables.push({ name, count: Number(row.count) });
    targets.push({ name, table });
    versions.push([oid, row.version]);
  }
  const details = { key, sha256: state.sha256, tables, dependents };
  const confirmation = createHash('sha256').update(JSON.stringify([
    owner, active.generation_id, state.revision, state.policy, details, versions,
  ])).digest('hex');
  return { report: { ...details, confirmation }, targets, policy: state.policy };
}

export async function previewDataPurge(tx: ReleaseTransaction, key: string) {
  return (await inventory(tx, key)).report;
}

/** The caller verifies the referenced backup and releases media in this same transaction. */
export async function purgeData(tx: ReleaseTransaction, key: string, input: Approval) {
  const approval = purgeApproval.parse(input);
  await requireReadCommitted(tx);
  const { report, targets, policy } = await inventory(tx, key, approval);
  if (report.dependents.length) throw new Error('Enabled dependents require this data');
  if (report.confirmation !== approval.confirmation) throw new Error('Invalid or stale data purge confirmation');
  // An outstanding reservation must continue to prevent a replay after reinstallation.
  for (const { name, table } of targets) {
    const expiry = policy.retention.find(rule => rule.table === name && rule.rule === 'expire');
    if (!expiry) continue;
    const [live] = await tx.execute(sql`
      SELECT 1 FROM ONLY ${table} WHERE ${sql.identifier(expiry.column)} > statement_timestamp() LIMIT 1
    `);
    if (live) throw new Error('Wait for reservation expiry before purging data');
  }
  for (const { table } of targets) await tx.execute(sql`DELETE FROM ONLY ${table}`);
  await tx.execute(sql`UPDATE extension_data_policies SET revision = gen_random_uuid() WHERE package_key = ${key}`);
  return report;
}
