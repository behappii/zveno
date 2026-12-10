import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assertStorageKey, StorageNotFound, type Storage } from './storage.ts';

export class DiskStorage implements Storage {
  readonly root: string;
  private readonly publicBase: string;

  constructor(root: string, publicBase = '/media') {
    this.root = resolve(root);
    this.publicBase = publicBase.replace(/\/+$/, '');
  }

  private path(key: string): string {
    assertStorageKey(key);
    return resolve(this.root, key);
  }

  async put(key: string, body: Readable, _options: { contentType: string }) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.part`;
    try {
      await pipeline(body, createWriteStream(temporary));
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async get(key: string) {
    const target = this.path(key);
    try {
      if (!(await stat(target)).isFile()) throw new StorageNotFound(key);
    } catch (error) {
      if (error instanceof StorageNotFound) throw error;
      throw new StorageNotFound(key);
    }
    return createReadStream(target);
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }

  publicUrl(key: string) {
    assertStorageKey(key);
    return `${this.publicBase}/${key}`;
  }
}
