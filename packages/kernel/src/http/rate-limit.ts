import type { RateLimitInput, RateLimitResult } from '../../../module-kit/src/index.ts';
export type { RateLimitInput, RateLimitResult };
export interface RequestRateLimitStore {
  consume(input: RateLimitInput & { now: Date }): Promise<RateLimitResult>;
}
export function validateRateLimitInput(input: RateLimitInput): void {
  if (typeof input.scope !== 'string' || !/^[\x01-\x7f]{1,128}$/.test(input.scope)
    || typeof input.key !== 'string' || !/^[\x01-\x7f]{1,256}$/.test(input.key)
    || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 2147483646
    || !Number.isSafeInteger(input.windowMs) || input.windowMs < 1 || input.windowMs > 86400000) {
    throw new Error('Invalid request rate limit policy');
  }
}
export function createRequestRateLimiter(options: { store: RequestRateLimitStore; now?: () => Date }) {
  return {
    async consumeRateLimit(input: RateLimitInput): Promise<RateLimitResult> {
      validateRateLimitInput(input);
      return options.store.consume({ ...input, now: (options.now ?? (() => new Date()))() });
    },
  };
}
