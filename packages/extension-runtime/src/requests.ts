import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import { digest, identity, operationStageSchema, packageKeySchema as key, releaseChange, type UpdateActor } from './operation-log.ts';

const uuid = z.uuid();
export const extensionCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('plan'), generation: uuid, request: releaseChange }),
  z.strictObject({ kind: z.literal('apply'), generation: uuid, planId: uuid, digest, confirmGrants: z.boolean() }),
]);
export type ExtensionCommand = z.infer<typeof extensionCommand>;

const grant = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/);
const job = z.strictObject({ key, id: z.string().regex(/^[a-z][a-z0-9-]*$/) });
const version = z.strictObject({
  version: z.string().regex(/^[0-9][0-9A-Za-z.+-]{0,254}$/),
  publisher: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  source: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
  sha256: digest, enabled: z.boolean(), grants: z.array(grant), unpackedBytes: z.number().int().nonnegative(),
  dependencies: z.array(z.strictObject({
    key, range: z.string().regex(/^[~^]?[0-9][0-9A-Za-z.+-]{0,254}$/), optional: z.boolean(),
  })),
});
const preview = z.strictObject({
  id: uuid, generation: uuid, digest, expiresAt: z.iso.datetime(), request: releaseChange,
  pending: z.array(job), tasks: z.array(job.extend({ version: z.number().int().positive() })),
  newGrants: z.array(grant),
  changes: z.array(z.strictObject({ key, from: version.nullable(), to: version.nullable() })),
  purge: z.strictObject({ tables: z.array(z.strictObject({
    name: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/), count: z.number().int().nonnegative(),
  })) }).optional(),
});
export const extensionReply = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('planned'), plan: preview }),
  z.strictObject({ status: z.literal('queued'), operationId: uuid }),
  z.strictObject({ status: z.literal('rejected'), code: z.enum([
    'disabled', 'invalid_command', 'expired', 'stale_generation', 'forbidden', 'grants_required', 'plan_changed', 'unavailable',
  ]) }),
]);
export type ExtensionReply = z.infer<typeof extensionReply>;

const status = z.strictObject({
  id: uuid, stage: operationStageSchema, generation: uuid, target: uuid,
  action: z.enum([...releaseChange.options[0].shape.action.options, ...releaseChange.options[1].shape.action.options]),
  key,
});
type Connection = Pick<Database, 'execute'>;

/** Match one server-resolved login without exposing a reusable session identifier in the replies table. */
export function extensionReplyBinding(actor: UpdateActor, id: string) {
  const { siteId, ownerId, epoch, sessionId } = actor;
  return createHash('sha256').update(JSON.stringify([uuid.parse(id), siteId, ownerId, epoch, sessionId])).digest('hex');
}

/** The actor comes from the authenticated server, never the command body. */
export async function postExtensionCommand(db: Connection, actor: UpdateActor, command: ExtensionCommand): Promise<string> {
  const { siteId, ownerId, epoch, sessionId } = identity.parse(actor);
  const body = JSON.stringify(extensionCommand.parse(command));
  // A slow request can retain its slot across a wrap. Try at most one full turn.
  for (let attempt = 0; attempt < 128; attempt++) {
    const [row] = await db.execute<{ id: string }>(sql`
      INSERT INTO extension_requests (site_id, owner_id, owner_epoch, session_id, command)
      VALUES (${siteId}, ${ownerId}, ${epoch}, ${sessionId}, ${body}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id
    `).catch(() => { throw new Error('Extension inbox unavailable'); });
    if (row) return row.id;
  }
  throw new Error('Extension inbox full');
}

export async function readExtensionReply(db: Connection, actor: UpdateActor, id: string): Promise<ExtensionReply | null> {
  const [row] = await db.execute(sql`
    SELECT reply FROM extension_request_results
    WHERE request_id = ${uuid.parse(id)} AND binding = ${extensionReplyBinding(identity.parse(actor), id)}
  `);
  return row ? extensionReply.parse(row.reply) : null;
}

export async function readExtensionStatus(db: Connection, operationId: string) {
  const [row] = await db.execute(sql`
    SELECT id, stage, generation, target, action, key FROM extension_operation_status
    WHERE id = ${uuid.parse(operationId)}
  `);
  return row ? status.parse(row) : null;
}
