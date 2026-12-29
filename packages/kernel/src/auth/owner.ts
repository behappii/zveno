import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import { MAX_DB_INTEGER } from '@zveno/module-kit';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
export type SiteOwner = { siteId: string; ownerId: number | null; epoch: string };
const adminId = z.number().int().positive().max(MAX_DB_INTEGER);
const assignment = z.strictObject({
  siteId: z.uuid(),
  ownerId: adminId.nullable(),
  expectedEpoch: z.uuid(),
  actorId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
});

export async function readSiteOwner(db: Pick<Database, 'execute'>): Promise<SiteOwner> {
  const [site] = await db.execute<SiteOwner>(sql`
    SELECT site_id AS "siteId", owner_id AS "ownerId", epoch FROM extension_site
  `);
  if (!site) throw new Error('Missing site identity');
  return site;
}

/** Operator only. A transaction argument creates a savepoint, never an independent commit. */
export async function assignSiteOwner(
  db: Database | Transaction, input: z.infer<typeof assignment>,
): Promise<SiteOwner> {
  const { siteId, ownerId, expectedEpoch, actorId } = assignment.parse(input);
  return db.transaction(async tx => {
    // A savepoint inherits its caller's isolation. An old snapshot could
    // leave sessions issued while waiting on the user locks in the database.
    const [level] = await tx.execute(sql`SHOW transaction_isolation`);
    if (level.transaction_isolation !== 'read committed') throw new Error('Owner assignment requires READ COMMITTED');
    const current = await readSiteOwner(tx);
    if (current.siteId !== siteId || current.epoch !== expectedEpoch) throw new Error('Site or owner changed');
    // Login and role changes lock users first. Use the same order and then
    // compare the epoch again, in case another operator won while we waited.
    const accounts = await tx.execute<{ id: number; role: string }>(sql`
      SELECT id, role FROM users WHERE id IN (${current.ownerId}, ${ownerId}) ORDER BY id FOR UPDATE
    `);
    if (ownerId !== null && !accounts.some(row => row.id === ownerId && row.role === 'admin')) {
      throw new Error('Site owner must be an existing administrator');
    }
    const [updated] = await tx.execute<SiteOwner>(sql`
      UPDATE extension_site
      SET owner_id = ${ownerId}, owner_role = ${ownerId === null ? null : 'admin'},
          epoch = gen_random_uuid(), actor_id = ${actorId}
      WHERE site_id = ${siteId} AND epoch = ${expectedEpoch}
      RETURNING site_id AS "siteId", owner_id AS "ownerId", epoch
    `);
    if (!updated) throw new Error('Site or owner changed');
    return updated;
  }, { isolationLevel: 'read committed' });
}

/** Recheck the approved identity inside the transaction performing the operation. */
export async function assertSiteOwner(tx: Pick<Transaction, 'execute'>, expected: SiteOwner & { ownerId: number }): Promise<void> {
  const { siteId, ownerId, epoch } = expected;
  const [admin] = await tx.execute(sql`
    SELECT id FROM users WHERE id = ${adminId.parse(ownerId)} AND role = 'admin' FOR SHARE
  `);
  const [site] = await tx.execute(sql`
    SELECT site_id FROM extension_site
    WHERE site_id = ${siteId} AND owner_id = ${ownerId} AND epoch = ${epoch} FOR SHARE
  `);
  if (!admin || !site) throw new Error('Site owner authorization expired');
}
