import { join } from 'node:path';
import type { Database } from '../../../packages/db/src/index.ts';
import { assertRelativePath, checkDirectory, inspectPath, MAX_FILES, MAX_MANIFEST_BYTES } from './files.ts';
import { readObjectInventory, themeFiles } from './inventory.ts';
import { DUMP_FILE, type Manifest } from './manifest.ts';

type Header = Omit<Manifest, 'files'>;
const sha256 = '0'.repeat(64);

// Compute the JSON size incrementally. The dump and some logos have no known
// length until export, so reserve the maximum number of decimal digits.
export class TransferEstimate {
  private objects = 0;
  private themeFiles = 0;
  private knownFileBytes = 0;
  private unknownObjectSizes = 0;
  private manifestBytes: number;

  constructor(header: Header) {
    const dump = { path: DUMP_FILE, size: Number.MAX_SAFE_INTEGER, sha256 };
    this.manifestBytes = Buffer.byteLength(JSON.stringify({ ...header, files: [dump] }) + '\n');
  }

  add(path: string, size?: number, contentType?: string) {
    if (1 + this.objects + this.themeFiles >= MAX_FILES) {
      throw new Error(`Transfer would exceed ${MAX_FILES} files including the dump.`);
    }
    assertRelativePath(path);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(this.knownFileBytes + size))) {
      throw new Error('Invalid transfer file size.');
    }
    if (contentType) this.objects++;
    else this.themeFiles++;
    if (size === undefined) this.unknownObjectSizes++;
    else this.knownFileBytes += size;
    const entry = { path, size: size ?? Number.MAX_SAFE_INTEGER, sha256, contentType };
    this.manifestBytes += 1 + Buffer.byteLength(JSON.stringify(entry));
  }

  report() {
    return {
      files: this.objects + this.themeFiles + 1, objects: this.objects, themeFiles: this.themeFiles,
      knownFileBytes: this.knownFileBytes, unknownObjectSizes: this.unknownObjectSizes,
      manifestBytesUpperBound: this.manifestBytes, maxManifestBytes: MAX_MANIFEST_BYTES, maxFiles: MAX_FILES,
      fits: this.manifestBytes <= MAX_MANIFEST_BYTES,
    };
  }
}

export async function estimateInventory(db: Database, header: Header, themes: string) {
  await checkDirectory(themes, true);
  const estimate = new TransferEstimate(header);
  for (const file of await readObjectInventory(db)) {
    estimate.add('objects/' + file.key, file.size, file.contentType);
  }
  for await (const path of themeFiles(db, themes)) {
    const info = await inspectPath(join(themes, path));
    if (!info?.isFile()) throw new Error('Theme file changed during inventory. Retry the estimate.');
    estimate.add('themes/' + path, info.size);
  }
  return estimate.report();
}
