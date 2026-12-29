import { media, sessions, settings, users, type Database } from '@zveno/db';
import { sql } from 'drizzle-orm';

const timeoutMs = 1_500;

// One in-flight operation per dependency. A timed-out renderer must not prevent
// a replacement theme from being checked while its predecessor is still stuck.
export function boundedProbe(probe: () => Promise<boolean>) {
  let pending: Promise<boolean> | undefined;

  return (deadline = performance.now() + timeoutMs) => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) return Promise.resolve(false);
    if (pending) return pending;
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), remaining);
    });
    // Keep returning 503 after the deadline until the underlying work settles.
    // A disconnected database or stalled renderer must not grow a queue of probes.
    const result = probe().then(ok => ok && performance.now() < deadline, () => false).finally(() => {
      clearTimeout(timer);
      pending = undefined;
    });
    pending = Promise.race([result, timeout]);
    return pending;
  };
}

export function createReadinessCheck(db: Database, themeReady?: (deadline: number) => Promise<boolean>) {
  const databaseReady = boundedProbe(async () => {
    // Validate the active schema and read permissions without fetching site data.
    await db.execute(sql`SELECT ${sessions.ownerEpoch}, site.owner_id, site.epoch, retained.media_id
      FROM ${users}, ${sessions}, ${settings}, ${media}, extension_site AS site, extension_retained_media AS retained LIMIT 0`);
    return true;
  });
  return async () => {
    const deadline = performance.now() + timeoutMs;
    return await databaseReady(deadline) && (!themeReady || await themeReady(deadline));
  };
}
