import { createDb } from '@zveno/db';
import { assignSiteOwner, readSiteOwner } from '@zveno/kernel/auth/owner';

export async function ownerCommand(args: readonly string[]) {
  const [action, siteId, expectedEpoch, id] = args;
  const show = action === 'show' && args.length === 1;
  const revoke = action === 'revoke' && args.length === 3;
  const assign = action === 'assign' && args.length === 4 && /^[1-9]\d{0,9}$/.test(id);
  if (!show && !assign && !revoke) {
    throw new Error('Usage: cms extension owner show | assign <site-id> <epoch> <admin-id> | revoke <site-id> <epoch>');
  }
  if (!process.env.DATABASE_URL) throw new Error('Specify DATABASE_URL for an operator connection.');
  try {
    const { db, close } = createDb(process.env.DATABASE_URL);
    try {
      return show ? await readSiteOwner(db) : await assignSiteOwner(db, {
        siteId, expectedEpoch, ownerId: assign ? Number(id) : null, actorId: 'operator',
      });
    } finally { await close(); }
  } catch {
    // Do not leak credentials, validation input or the failing SQL through the CLI.
    throw new Error('Owner operation failed. Check migrations, operator access, site ID, epoch and administrator ID.');
  }
}
