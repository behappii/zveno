import { isDeepStrictEqual } from 'node:util';
import { sql } from 'drizzle-orm';
import { packageKey, type ReleasePackage } from '@zveno/extension-kit';
import {
  extensionCommand, extensionReply, extensionReplyBinding, lockActiveRelease,
  type ExtensionCommand, type ExtensionReply, type ReleaseTransaction, type UpdateActor,
} from '@zveno/extension-runtime';
import { assertExtensionActor } from '@zveno/kernel/auth/extension-actor';
import type { ChangeContext, Prepared } from './extension-lifecycle.ts';
import { createOperatorUpdates } from './extension-updates.ts';

type Preview = Extract<ExtensionReply, { status: 'planned' }>['plan'];
type Rejection = Extract<ExtensionReply, { status: 'rejected' }>;
type Apply = Extract<ExtensionCommand, { kind: 'apply' }>;
type Submission = UpdateActor & { id: string; command: unknown };

function describe(pkg: ReleasePackage | undefined) {
  if (!pkg) return null;
  const { manifest, source, sha256, enabled, grants } = pkg;
  const dependencies = (ranges: Record<string, string>, optional: boolean) =>
    Object.keys(ranges).sort().map(key => ({ key, range: ranges[key], optional }));
  return {
    version: manifest.version, publisher: manifest.publisher, source, sha256, enabled, grants,
    unpackedBytes: manifest.files.reduce((sum, file) => sum + file.size, 0),
    dependencies: [...dependencies(manifest.dependencies, false), ...dependencies(manifest.optionalDependencies, true)],
  };
}

/** Project only reviewed fields. In particular, a pending SQL migration includes a private path. */
function preview(plan: Prepared, id: string, expiresAt: string): Preview {
  const current = new Map(plan.current.map(pkg => [packageKey(pkg), pkg]));
  const target = new Map(plan.packages.map(pkg => [packageKey(pkg), pkg]));
  const changes = [];
  const newGrants = [];
  for (const key of new Set([...current.keys(), ...target.keys()])) {
    const from = describe(current.get(key));
    const to = describe(target.get(key));
    if (isDeepStrictEqual(from, to)) continue;
    changes.push({ key, from, to });
    if (to?.enabled) {
      const active = from?.enabled ? from.grants : [];
      newGrants.push(...to.grants.filter(grant => !active.includes(grant)));
    }
  }
  return {
    id, expiresAt, generation: plan.generation, digest: plan.digest, request: plan.request, changes, newGrants,
    pending: plan.pending.map(({ key, id }) => ({ key, id })),
    tasks: plan.tasks.map(({ key, id, version }) => ({ key, id, version })),
    ...(plan.purge ? { purge: { tables: plan.purge.tables.map(({ name, count }) => ({ name, count })) } } : {}),
  };
}

class Rejected extends Error {
  constructor(readonly code: Rejection['code']) { super(code); }
}

async function checkFresh(tx: ReleaseTransaction, id: string, actor: UpdateActor) {
  await assertExtensionActor(tx, actor).catch(() => { throw new Rejected('forbidden'); });
  const [fresh] = await tx.execute(sql`
    SELECT 1 FROM extension_requests WHERE id = ${id} AND created_at <= clock_timestamp()
      AND created_at > clock_timestamp() - interval '2 minutes'
  `);
  if (!fresh) throw new Rejected('expired');
}

// Results and previews are evicted independently of the operation journal.
// Recover only the ID. A replay never renews authority to perform a change.
async function replay(tx: ReleaseTransaction, actor: UpdateActor, command: Apply) {
  const [row] = await tx.execute<{ id: string; confirmed_grants: boolean }>(sql`
    SELECT o.id, o.confirmed_grants FROM extension_operations o
    JOIN extension_update_plans p ON p.id = o.plan_id
    WHERE o.confirmed_grants IS NOT NULL AND p.id = ${command.planId}
      AND p.source_generation = ${command.generation} AND p.digest = ${command.digest}
      AND p.site_id = ${actor.siteId} AND p.owner_id = ${actor.ownerId}
      AND p.owner_epoch = ${actor.epoch} AND p.session_id = ${actor.sessionId}
      AND o.previous_generation = p.source_generation AND o.plan_digest = p.digest
      AND o.actor_id = p.owner_id::text
  `);
  if (row && row.confirmed_grants !== command.confirmGrants) throw new Rejected('plan_changed');
  return row?.id;
}

async function confirmation(tx: ReleaseTransaction, actor: UpdateActor, command: Apply) {
  const { planId, digest, generation } = command;
  const [row] = await tx.execute<{
    request_id: string; reply: unknown; binding: string; expires_at: string; expired: boolean; operation: string | null;
  }>(sql`
    SELECT r.request_id, r.reply, r.binding, p.expires_at, p.expires_at <= clock_timestamp() AS expired, o.id AS operation
    FROM extension_request_results r JOIN extension_update_plans p ON p.id = r.plan_id
    LEFT JOIN extension_operations o ON o.plan_id = p.id
    WHERE p.id = ${planId} AND p.digest = ${digest} AND p.source_generation = ${generation}
      AND p.site_id = ${actor.siteId} AND p.owner_id = ${actor.ownerId}
      AND p.owner_epoch = ${actor.epoch} AND p.session_id = ${actor.sessionId}
  `);
  if (!row || row.binding !== extensionReplyBinding(actor, row.request_id)) throw new Rejected('plan_changed');
  const reply = extensionReply.parse(row.reply);
  if (reply.status !== 'planned' || reply.plan.id !== planId || reply.plan.digest !== digest
    || reply.plan.generation !== generation) throw new Rejected('plan_changed');
  if (reply.plan.newGrants.length && !command.confirmGrants) throw new Rejected('grants_required');
  return { ...row, plan: reply.plan };
}

async function handle(ctx: ChangeContext, tx: ReleaseTransaction, { id, command, ...actor }: Submission) {
  const parsed = extensionCommand.safeParse(command);
  if (!parsed.success) throw new Rejected('invalid_command');
  const input = parsed.data;
  const active = await lockActiveRelease(tx);
  if (!active) throw new Rejected('stale_generation');
  await checkFresh(tx, id, actor);
  const existing = input.kind === 'apply' ? await replay(tx, actor, input) : undefined;
  if (existing) return extensionReply.parse({ status: 'queued', operationId: existing });
  const approved = input.kind === 'apply' ? await confirmation(tx, actor, input) : undefined;
  // An exact replay can recover the ID even after the pointer has switched.
  if (approved?.operation) return extensionReply.parse({ status: 'queued', operationId: approved.operation });
  if (input.generation !== active) throw new Rejected('stale_generation');
  if (approved?.expired) throw new Rejected('expired');

  let resolved: Prepared | undefined;
  const service = createOperatorUpdates(ctx, actor, {
    tx,
    resolved(plan) {
      if (approved && !isDeepStrictEqual(approved.plan,
        preview(plan, approved.plan.id, new Date(approved.expires_at).toISOString()))) throw new Rejected('plan_changed');
      resolved = plan;
    },
  });
  let reply: ExtensionReply;
  if (input.kind === 'plan') {
    const plan = await service.planUpdate(input.request);
    if (!resolved || plan.generation !== input.generation) throw new Rejected('stale_generation');
    reply = { status: 'planned', plan: preview(resolved, plan.id, plan.expiresAt.toISOString()) };
  } else {
    const operationId = await service.applyUpdate(input.planId, input.generation);
    await tx.execute(sql`UPDATE extension_operations SET confirmed_grants = ${input.confirmGrants}
      WHERE id = ${operationId} AND plan_id = ${input.planId}`);
    reply = { status: 'queued', operationId };
  }
  await checkFresh(tx, id, actor);
  return extensionReply.parse(reply);
}

async function prune(tx: ReleaseTransaction) {
  // Keep the journal and all plans referenced by it. A result may outlive
  // its unconfirmed plan for a few minutes, but cannot renew that approval.
  await tx.execute(sql`
    DELETE FROM extension_requests WHERE processed_at < statement_timestamp() - interval '15 minutes'
      OR id IN (SELECT id FROM extension_requests WHERE processed_at IS NOT NULL
        ORDER BY processed_at DESC, queue_number DESC OFFSET 256)
  `);
  await tx.execute(sql`
    DELETE FROM extension_update_plans p WHERE p.expires_at <= statement_timestamp()
      AND NOT EXISTS (SELECT 1 FROM extension_operations o WHERE o.plan_id = p.id)
  `);
}

/** One inbox row, decision and reply commit together. The service uses
 * savepoints inside this transaction, never a second pooled connection. */
export async function processExtensionCommand(ctx: ChangeContext, options: { enabled: boolean }): Promise<boolean> {
  return ctx.db.transaction(async tx => {
    const [submission] = await tx.execute<Submission>(sql`
      SELECT id, site_id AS "siteId", owner_id AS "ownerId", owner_epoch AS epoch, session_id AS "sessionId", command
      FROM extension_requests WHERE command IS NOT NULL AND processed_at IS NULL
      ORDER BY created_at, queue_number LIMIT 1 FOR UPDATE SKIP LOCKED
    `);
    if (submission) {
      let reply: ExtensionReply;
      try {
        if (options.enabled !== true) throw new Rejected('disabled');
        reply = await tx.transaction(inner => handle(ctx, inner, submission));
      } catch (error) {
        reply = { status: 'rejected', code: error instanceof Rejected ? error.code : 'unavailable' };
      }
      const { id } = submission;
      await tx.execute(sql`
        INSERT INTO extension_request_results (request_id, binding, plan_id, reply)
        VALUES (${id}, ${extensionReplyBinding(submission, id)}, ${reply.status === 'planned' ? reply.plan.id : null},
          ${JSON.stringify(reply)}::jsonb)
      `);
      await tx.execute(sql`UPDATE extension_requests SET processed_at = clock_timestamp() WHERE id = ${id}`);
    }
    await prune(tx);
    return !!submission;
  }, { isolationLevel: 'read committed' });
}
