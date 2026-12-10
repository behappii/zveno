import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SecurityServices } from '../../../module-kit/src/index.ts';

// A shared explicit key is required on every instance. Rotation invalidates tokens
// and changes client buckets; there is intentionally no implicit key generation.
export function validateRequestTokenSecret(secret: string): void {
  if (typeof secret !== 'string' || secret.length !== 64 || !/^[a-fA-F0-9]{64}$/.test(secret)) throw new Error('REQUEST_TOKEN_SECRET must contain 64 hexadecimal characters');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateJson(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value !== 'object' || ancestors.has(value)) throw new Error('Token payload must be JSON data');
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error('Token payload must contain plain JSON objects');
  }
  if (Object.getOwnPropertySymbols(value).length) throw new Error('Token payload must be JSON data');
  ancestors.add(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
      throw new Error('Token payload must contain plain JSON arrays');
    }
    // Only indexed data properties and the standard length are supported.
    // Inspect descriptors so accessors and serialization hooks never execute.
    for (let i = 0; i < value.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
      if (!descriptor?.enumerable || !('value' in descriptor)) throw new Error('Token payload must be JSON data');
      validateJson(descriptor.value, ancestors);
    }
  } else {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
      if (!descriptor.enumerable || !('value' in descriptor)) throw new Error('Token payload must be JSON data');
      validateJson(descriptor.value, ancestors);
    }
  }
  ancestors.delete(value);
}

export function createSignedTokenService(options: { secret: string; now?: () => Date }): Pick<SecurityServices, 'signToken' | 'verifyToken' | 'clientKey'> {
  validateRequestTokenSecret(options.secret);
  const secret = Buffer.from(options.secret, 'hex');
  const now = options.now ?? (() => new Date());
  const hmac = (domain: string, data: string) => createHmac('sha256', secret).update(domain).update('\0').update(data).digest();
  return {
    signToken({ purpose, payload, expiresAt }) {
      const expiry = expiresAt.getTime();
      if (!purpose || !isObject(payload) || !Number.isSafeInteger(expiry) || expiry <= now().getTime()) throw new Error('Invalid token input');
      validateJson(payload);
      const envelope = Buffer.from(JSON.stringify({ purpose, payload, expiresAt: expiry })).toString('base64url');
      const signed = `v1.${envelope}`;
      const token = `${signed}.${hmac('zveno.request-token.v1', signed).toString('base64url')}`;
      if (token.length > 4096) throw new Error('Token exceeds maximum length');
      return token;
    },
    verifyToken(token, purpose) {
      try {
        if (typeof token !== 'string' || token.length > 4096 || !/^[\x00-\x7f]*$/.test(token)) return null;
        const match = /^v1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(token);
        if (!match || match[0] !== token) return null;
        const envelope = Buffer.from(match[1], 'base64url');
        const signature = Buffer.from(match[2], 'base64url');
        if (envelope.toString('base64url') !== match[1] || signature.toString('base64url') !== match[2]) return null;
        const expected = hmac('zveno.request-token.v1', `v1.${match[1]}`);
        if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;
        const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(envelope));
        if (!isObject(parsed) || Object.keys(parsed).length !== 3 || parsed.purpose !== purpose || !isObject(parsed.payload)
          || !Number.isSafeInteger(parsed.expiresAt) || (parsed.expiresAt as number) <= now().getTime()) return null;
        return parsed.payload;
      } catch { return null; }
    },
    clientKey: (ip) => hmac('zveno.client-key.v1', ip).toString('hex'),
  };
}
