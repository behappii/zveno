import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import { StorageNotFound, type Storage } from '../../packages/kernel/src/storage/storage.ts';

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function storageContract(name: string, make: () => Promise<{ storage: Storage; cleanup: () => Promise<void> }>, options: { skip?: boolean } = {}) {
  test(`${name}: stores, reads and deletes files by key`, { skip: options.skip }, async () => {
    const { storage, cleanup } = await make();
    const prefix = `contract/${Date.now()}`;
    try {
      const body = Buffer.from('zveno storage contract');
      await storage.put(`${prefix}/a.txt`, Readable.from(body), { contentType: 'text/plain' });
      assert.deepEqual(await readAll(await storage.get(`${prefix}/a.txt`)), body);

      const big = Buffer.alloc(6 * 1024 * 1024, 7);
      await storage.put(`${prefix}/big.bin`, Readable.from(big), { contentType: 'application/octet-stream' });
      assert.equal((await readAll(await storage.get(`${prefix}/big.bin`))).length, big.length);

      await assert.rejects(() => storage.get(`${prefix}/missing.txt`), StorageNotFound);
      await storage.delete(`${prefix}/a.txt`);
      await storage.delete(`${prefix}/a.txt`);
      await assert.rejects(() => storage.get(`${prefix}/a.txt`), StorageNotFound);
      await storage.delete(`${prefix}/big.bin`);

      assert.match(storage.publicUrl(`${prefix}/a.txt`), new RegExp(`/${prefix}/a\\.txt$`));
      for (const bad of ['../x', '/abs', 'a/../b', 'A B', '', 'a//b', 'a\\b', `a/${'x'.repeat(201)}`, Array.from({ length: 200 }, () => 'abcdef').join('/')]) {
        await assert.rejects(() => storage.put(bad, Readable.from(body), { contentType: 'text/plain' }), /key/i, bad);
      }
    } finally {
      await cleanup();
    }
  });
}
