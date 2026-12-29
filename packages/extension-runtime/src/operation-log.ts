import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import type { ReleaseTransaction } from './registry.ts';

export const digest = z.string().regex(/^[0-9a-f]{64}$/);
const key = z.string().regex(/^(?:module|plugin|theme)\/[a-z][a-z0-9-]{0,63}$/);
export const releaseChange = z.union([
  z.strictObject({ action: z.enum(['install', 'update']), key, sha256: digest }),
  z.strictObject({ action: z.enum(['enable', 'disable', 'remove', 'purge', 'rollback']), key }),
]);
export type ReleaseChange = z.infer<typeof releaseChange>;
export const identity = z.strictObject({
  siteId: z.uuid(), ownerId: z.number().int().positive(), epoch: z.uuid(), sessionId: z.uuid(),
});
export type UpdateActor = z.infer<typeof identity>;

export const lifecycle = [
  'queued', 'draining', 'drained', 'backing-up', 'backed-up', 'migrating',
  'migrated', 'probing', 'verified', 'published', 'ready',
] as const;
const stage = z.enum([...lifecycle, 'recovery', 'aborted', 'restored']);
export type OperationStage = z.infer<typeof stage>;
export type OperationId = string;

const approval = z.object({
  planId: z.uuid(), actor: identity, request: releaseChange, generation: z.uuid(),
  digest, compositionDigest: digest, targetDigest: digest, hasWork: z.boolean(), expired: z.boolean(),
});
const operation = approval.extend({
  id: z.uuid(), stage, target: z.uuid(), backupRef: digest.nullable(),
});
export type UpdateOperation = z.infer<typeof operation>;
type Reader = Pick<Database, 'execute'>;

const details = sql`p.id AS "planId", p.request, p.source_generation AS generation,
  p.digest, p.composition_digest AS "compositionDigest", p.target_digest AS "targetDigest", p.has_work AS "hasWork",
  clock_timestamp() >= p.expires_at AS expired,
  jsonb_build_object('siteId', p.site_id, 'ownerId', p.owner_id, 'epoch', p.owner_epoch,
    'sessionId', p.session_id) AS actor`;

export async function readApproval(db: Reader, id: string) {
  const [row] = await db.execute(sql`SELECT ${details} FROM extension_update_plans p WHERE p.id = ${z.uuid().parse(id)}`);
  if (!row) throw new Error('Unknown update approval');
  return approval.parse(row);
}

/** Operator only. Never return the plan's session binding through the web API. */
export async function readUpdateOperation(db: Reader, id: OperationId) {
  const [row] = await db.execute(sql`
    SELECT o.id, o.stage, o.target_generation AS target, o.backup_ref AS "backupRef", ${details}
    FROM extension_operations o JOIN extension_update_plans p ON p.id = o.plan_id
    WHERE o.id = ${z.uuid().parse(id)} AND o.previous_generation = p.source_generation
      AND o.plan_digest = p.digest AND o.actor_id = p.owner_id::text
  `);
  if (!row) throw new Error('Missing or inconsistent update operation');
  return operation.parse(row);
}

export async function pendingUpdate(db: Reader) {
  const [row] = await db.execute<{ id: string; plan_id: string }>(sql`SELECT id, plan_id FROM extension_operations
    WHERE plan_id IS NOT NULL AND stage NOT IN ('ready', 'aborted', 'restored')`);
  return row;
}

export async function logStage(tx: ReleaseTransaction, id: string, value: OperationStage) {
  await tx.execute(sql`INSERT INTO extension_update_events (operation_id, stage) VALUES (${id}, ${value})`);
}

export async function moveStage(tx: ReleaseTransaction, op: UpdateOperation, next: OperationStage, backup?: string) {
  const result = ['ready', 'restored', 'aborted'].includes(next)
    ? JSON.stringify({ outcome: next, action: op.request.action, key: op.request.key })
    : null;
  const [moved] = await tx.execute(sql`UPDATE extension_operations
    SET stage = ${stage.parse(next)}, updated_at = clock_timestamp(), backup_ref = ${backup ?? op.backupRef},
        result = ${result}::jsonb
    WHERE id = ${op.id} AND stage = ${op.stage} RETURNING id`);
  if (!moved) throw new Error('Update stage changed');
  await logStage(tx, op.id, next);
  return readUpdateOperation(tx, op.id);
}

export { key as packageKeySchema, stage as operationStageSchema };
