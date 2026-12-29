import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import type { ReleasePackage } from '@zveno/extension-kit';
import { lockRelease, prepareGeneration, publishGeneration, verifyGeneration, type ReleaseTransaction } from './registry.ts';
import {
  digest, identity, lifecycle, logStage, moveStage, pendingUpdate, readApproval, readUpdateOperation, releaseChange,
  type OperationId, type OperationStage, type ReleaseChange, type UpdateActor, type UpdateOperation,
} from './operation-log.ts';

type Composition = {
  request: ReleaseChange; generation: string; digest: string; compositionDigest: string; targetDigest: string;
  owner: Omit<UpdateActor, 'sessionId'>;
  packages: readonly ReleasePackage[];
  pending: readonly unknown[]; tasks: readonly unknown[];
};
export type ReleasePlan = {
  id: string; generation: string; digest: string; expiresAt: Date; request: ReleaseChange;
};
type UpdateOptions<P extends Composition> = {
  db: Pick<Database, 'transaction' | 'execute'>; root: string; actor: UpdateActor;
  authorize(tx: ReleaseTransaction, actor: UpdateActor): Promise<void>;
  resolve(tx: ReleaseTransaction, request: ReleaseChange): Promise<P>;
  stage(plan: P): Promise<void>;
  verifyPublished(tx: ReleaseTransaction, op: UpdateOperation): Promise<void>;
  beforePublish(tx: ReleaseTransaction, plan: P, op: UpdateOperation): Promise<void>;
};

function assertOwner(plan: Composition, { siteId, ownerId, epoch }: UpdateActor) {
  if (!isDeepStrictEqual(plan.owner, { siteId, ownerId, epoch })) throw new Error('Update authorization changed');
}

function assertActor(actor: UpdateActor, approved: UpdateActor) {
  if (!isDeepStrictEqual(actor, approved)) throw new Error('Update authorization changed');
}

function assertTransition(from: OperationStage, next: OperationStage, backup?: string) {
  const pos = lifecycle.findIndex(stage => stage === from);
  if (pos < 0 || !next || lifecycle[pos + 1] !== next) throw new Error('Invalid update transition');
  if (next === 'backed-up' ? !digest.safeParse(backup).success : backup !== undefined) {
    throw new Error('Unexpected or missing backup reference');
  }
}

/** Only the trusted operator constructs a service. Its context, session and
 * callbacks are never deserialized from a request. One slot per site. */
export function createUpdateService<P extends Composition>(options: UpdateOptions<P>) {
  const { db, root, authorize, resolve, stage, beforePublish } = options;
  const actor = identity.parse(options.actor);
  const transaction = <T>(work: (tx: ReleaseTransaction) => Promise<T>) =>
    db.transaction(work, { isolationLevel: 'read committed' });

  async function planUpdate(input: ReleaseChange): Promise<ReleasePlan> {
    const request = releaseChange.parse(input);
    return transaction(async tx => {
      const [active] = await tx.execute<{ generation_id: string }>(sql`SELECT generation_id FROM extension_active`);
      if (!active) throw new Error('No accepted release');
      await lockRelease(tx, active.generation_id);
      await authorize(tx, actor);
      if (await pendingUpdate(tx)) throw new Error('Update already in progress');
      const plan = await resolve(tx, request);
      assertOwner(plan, actor);
      if (plan.generation !== active.generation_id) throw new Error('Release generation changed');
      const [row] = await tx.execute<{ id: string; expiresAt: string }>(sql`
        INSERT INTO extension_update_plans
          (source_generation, site_id, owner_id, owner_epoch, session_id, request, digest, composition_digest, target_digest, has_work)
        VALUES (${plan.generation}, ${actor.siteId}, ${actor.ownerId}, ${actor.epoch}, ${actor.sessionId},
          ${JSON.stringify(request)}::jsonb, ${plan.digest}, ${plan.compositionDigest}, ${plan.targetDigest},
          ${Boolean(plan.pending.length || plan.tasks.length)})
        RETURNING id, expires_at AS "expiresAt"`);
      return { id: row.id, generation: plan.generation, digest: plan.digest, expiresAt: new Date(row.expiresAt), request };
    });
  }

  async function applyUpdate(planId: string, expectedGeneration: string): Promise<OperationId> {
    return transaction(async tx => {
      await lockRelease(tx, z.uuid().parse(expectedGeneration));
      await authorize(tx, actor);
      const approval = await readApproval(tx, planId);
      assertActor(actor, approval.actor);
      if (expectedGeneration !== approval.generation) throw new Error('Release generation changed');
      const current = await pendingUpdate(tx);
      if (current?.plan_id === planId) return current.id;
      if (current) throw new Error('Update already in progress');
      if (approval.expired) throw new Error('Update approval expired');
      const plan = await resolve(tx, approval.request);
      assertOwner(plan, actor);
      if (plan.digest !== approval.digest || plan.compositionDigest !== approval.compositionDigest
        || plan.targetDigest !== approval.targetDigest) {
        throw new Error('Update approval changed');
      }
      await stage(plan);
      const target = await prepareGeneration(tx, root, approval.generation, plan.packages);
      await authorize(tx, actor);
      if ((await readApproval(tx, planId)).expired) throw new Error('Update approval expired');
      const [op] = await tx.execute<{ id: string }>(sql`
        INSERT INTO extension_operations
          (plan_id, stage, actor_id, previous_generation, target_generation, plan_digest)
        VALUES (${planId}, 'queued', ${String(actor.ownerId)}, ${approval.generation}, ${target}, ${approval.digest})
        RETURNING id`);
      await logStage(tx, op.id, 'queued');
      return op.id;
    });
  }

  async function advance(id: OperationId, from: OperationStage, next: OperationStage, backupRef?: string) {
    assertTransition(from, next, backupRef);
    return transaction(async tx => {
      const [locked] = await tx.execute(sql`SELECT id FROM extension_operations
        WHERE id = ${z.uuid().parse(id)} AND plan_id IS NOT NULL FOR UPDATE`);
      if (!locked) throw new Error('Unknown update operation');
      const op = await readUpdateOperation(tx, id);
      assertActor(actor, op.actor);
      if (op.stage === next) {
        if (backupRef && op.backupRef !== backupRef) throw new Error('Backup reference changed');
        return op;
      }
      if (op.stage !== from) throw new Error('Update stage changed');
      await lockRelease(tx, from === 'published' ? op.target : op.generation);
      await authorize(tx, actor);
      if (from === 'published') {
        await options.verifyPublished(tx, op);
      } else {
        const plan = await resolve(tx, op.request);
        assertOwner(plan, actor);
        const after = ['migrated', 'probing', 'verified', 'published'].includes(next);
        if (plan.generation !== op.generation || plan.compositionDigest !== op.compositionDigest
          || plan.targetDigest !== op.targetDigest
          || (!after && plan.digest !== op.digest)) throw new Error('Update approval changed');
        if (after && (plan.pending.length || plan.tasks.length)) throw new Error('Update work is incomplete');
        if (next !== 'published') await verifyGeneration(tx, root, op.target, plan.packages);
        if (next === 'published') {
          await beforePublish(tx, plan, op);
          await publishGeneration(tx, root, op.generation, op.target, plan.packages);
        }
      }
      await authorize(tx, actor);
      return moveStage(tx, op, next, backupRef);
    });
  }

  return { planUpdate, applyUpdate, advance, readOperation: (id: OperationId) => readUpdateOperation(db, id) };
}
