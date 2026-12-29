import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ReleaseSdkError } from '@zveno/extension-runtime';
import { platform } from './extension-platform.ts';

/** The service runs from a separate volume. Its import and require conditions
 * must both resolve to the host's dependencies before privileged code runs. */
export function assertServiceSdk(entry: string) {
  const host = createRequire(import.meta.url);
  const pkg = createRequire(entry);
  const parent = pathToFileURL(entry).href;
  try {
    for (const id of platform) {
      if (host.resolve(id) !== pkg.resolve(id)
        || import.meta.resolve(id) !== import.meta.resolve(id, parent)) {
        throw new ReleaseSdkError();
      }
    }
  } catch { throw new ReleaseSdkError(); }
}
