import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import { assertSiteOwner } from './owner.ts';

const actorIdentity = z.object({
  siteId: z.uuid(), ownerId: z.number().int().positive(), epoch: z.uuid(), sessionId: z.uuid(),
});
export type ExtensionActor = z.infer<typeof actorIdentity>;

const fresh = sql`
  s.created_at <= clock_timestamp()
  AND s.created_at > clock_timestamp() - interval '15 minutes'
  AND s.expires_at > clock_timestamp()
`;

// Driver errors can include the lookup hash in the bound parameters.
function deny(): never {
  throw new Error('Extension actor authorization expired');
}

/** Web lookup only. The hash comes from the authenticated server-side session. */
export async function resolveExtensionActor(
  db: Pick<Database, 'execute'>, ownerId: number, tokenHash: string,
): Promise<ExtensionActor> {
  if (!Number.isSafeInteger(ownerId) || ownerId < 1 || typeof tokenHash !== 'string' || !tokenHash) deny();
  const [actor] = await db.execute<ExtensionActor>(sql`
    SELECT e.site_id AS "siteId", e.owner_id AS "ownerId", e.epoch, s.id AS "sessionId"
    FROM extension_site e
    JOIN users u ON u.id = e.owner_id
    JOIN sessions s ON s.user_id = u.id AND s.owner_epoch = e.epoch AND s.role_at_login = u.role
    WHERE current_setting('transaction_isolation') = 'read committed'
      AND u.id = ${ownerId} AND u.role = 'admin' AND s.token_hash = ${tokenHash} AND ${fresh}
  `).catch(deny);
  if (!actor) deny();
  return actor;
}

/** Operator only, inside the transaction performing the approved operation. */
export async function assertExtensionActor(
  tx: Pick<Database, 'execute'>, actor: ExtensionActor,
): Promise<void> {
  const [level] = await tx.execute(sql`SHOW transaction_isolation`).catch(deny);
  if (level.transaction_isolation !== 'read committed') deny();
  const expected = actorIdentity.safeParse(actor);
  if (!expected.success) deny();
  await assertSiteOwner(tx, expected.data).catch(deny);
  const { sessionId, ownerId, epoch } = expected.data;
  // Keep the time checks outside the lock query. A session can expire while
  // waiting for another transaction even if that transaction changes no data.
  const [session] = await tx.execute(sql`
    WITH s AS MATERIALIZED (
      SELECT created_at, expires_at FROM sessions
      WHERE id = ${sessionId} AND user_id = ${ownerId} AND owner_epoch = ${epoch}
        AND role_at_login = 'admin'
      FOR SHARE
    )
    SELECT 1 FROM s WHERE ${fresh}
  `).catch(deny);
  if (!session) deny();
}
