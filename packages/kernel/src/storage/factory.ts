import { resolve } from 'node:path';
import type { RuntimeEnv } from '../env.ts';
import { DiskStorage } from './disk.ts';
import { S3Storage } from './s3.ts';
import type { Storage } from './storage.ts';

export function createStorage(env: RuntimeEnv['storage']): Storage {
  return env.kind === 's3'
    ? new S3Storage(env)
    : new DiskStorage(resolve(process.cwd(), env.uploadsDir));
}
