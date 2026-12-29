import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { Database } from '@zveno/db';
import { packageKey } from '@zveno/extension-kit';
import { pendingUpdate } from './operation-log.ts';
import { lockRelease, snapshot } from './registry.ts';
import { retireReleaseDirectory } from './volume.ts';

/** Operator only, after committing the removal of one previously disabled package. */
export async function retireReleaseFiles(db: Database, root: string, generation: string, key: string): Promise<boolean> {
  z.uuid().parse(generation);
  return db.transaction(async tx => {
    await lockRelease(tx, generation);
    if (await pendingUpdate(tx)) throw new Error('Update already in progress');
    const active = await snapshot(tx);
    const previous = await snapshot(tx, undefined, generation);
    const removed = previous.packages.find(pkg => packageKey(pkg) === key);
    if (!removed || removed.enabled || !isDeepStrictEqual(active.packages, previous.packages.filter(pkg => pkg !== removed))) {
      throw new Error('Expected removal of exactly one disabled package');
    }
    // Recheck after the marker becomes visible. Before that point a lost
    // connection could have let another operator publish the package again.
    return retireReleaseDirectory(root, removed, () => lockRelease(tx, generation));
  }, { isolationLevel: 'read committed' });
}
