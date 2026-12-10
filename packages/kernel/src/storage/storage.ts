import type { Readable } from 'node:stream';

export interface Storage {
  put(key: string, body: Readable, options: { contentType: string }): Promise<void>;
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  publicUrl(key: string): string;
}

export class StorageNotFound extends Error {
  constructor(key: string) {
    super(`Stored file not found: ${key}`);
    this.name = 'StorageNotFound';
  }
}

const keyPattern = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

export function assertStorageKey(key: string): void {
  if (
    key.length > 512
    || !keyPattern.test(key)
    || key.split('/').some((part) => part === '..' || part === '.' || part.length > 200)
  ) {
    throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
  }
}
