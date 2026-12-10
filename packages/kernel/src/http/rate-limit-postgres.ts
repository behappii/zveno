import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/src/index.ts';
import { validateRateLimitInput, type RequestRateLimitStore, type RateLimitInput } from './rate-limit.ts';

export class PostgresRequestRateLimitStore implements RequestRateLimitStore {
  private readonly db: Database;
  constructor(db: Database) { this.db = db; }
  async consume(input: RateLimitInput & { now: Date }) {
    validateRateLimitInput(input);
    const { scope, key, limit, windowMs, now } = input;
    const ms = now.getTime();
    if (!Number.isSafeInteger(ms)) throw new Error('Invalid request rate limit clock');
    const start = Math.floor(ms / windowMs) * windowMs;
    const end = start + windowMs;
    const hits = await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM request_rate_limits WHERE ctid IN
        (SELECT ctid FROM request_rate_limits WHERE expires_at <= ${now.toISOString()}::timestamptz
          LIMIT 100 FOR UPDATE SKIP LOCKED)`);
      const rows = await tx.execute<{ hits: number }>(sql`INSERT INTO request_rate_limits(scope,key,window_start,hits,expires_at)
        VALUES (${scope},${key},${new Date(start).toISOString()}::timestamptz,1,${new Date(end).toISOString()}::timestamptz)
        ON CONFLICT(scope,key,window_start) DO UPDATE SET hits =
          CASE WHEN request_rate_limits.hits < ${limit + 1} THEN request_rate_limits.hits + 1 ELSE ${limit + 1} END
        RETURNING hits`);
      return rows[0].hits;
    });
    return { allowed: hits <= limit, retryAfterSeconds: hits <= limit ? 0 : Math.max(1, Math.ceil((end - ms) / 1000)) };
  }
}
