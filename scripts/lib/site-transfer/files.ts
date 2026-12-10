import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, opendir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_FILES = 100_000;
export const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_PATH_BYTES = 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function assertRelativePath(path: string) {
  const bytes = Buffer.from(path);
  if (bytes.length > MAX_PATH_BYTES || bytes.toString('utf8') !== path || /[\\:\0]/.test(path)
    || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Invalid transfer path: ${JSON.stringify(path)}.`);
  }
}

export async function inspectPath(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function checkDirectory(path: string, allowMissing = false) {
  const absolute = resolve(path);
  const parent = dirname(absolute);
  if (parent !== absolute) await checkDirectory(parent, allowMissing);
  const info = await inspectPath(absolute);
  if (!info && allowMissing) return;
  if (!info?.isDirectory()) throw new Error(`Expected a directory without symbolic links at ${absolute}.`);
}

function containsPath(root: string, path: string) {
  const inner = relative(root, path);
  return !isAbsolute(inner) && inner !== '..' && !inner.startsWith('..' + sep);
}

export function assertSeparatePaths(paths: string[]) {
  for (const [index, path] of paths.entries()) {
    for (const other of paths.slice(0, index)) {
      if (containsPath(path, other) || containsPath(other, path)) {
        throw new Error(`Transfer paths overlap: ${path} and ${other}.`);
      }
    }
  }
}

export async function assertEmptyDirectory(path: string) {
  await checkDirectory(path, true);
  if (!await inspectPath(path)) return;
  for await (const item of await opendir(path)) {
    if (item.name === '.gitkeep' && item.isFile()) {
      const marker = join(path, item.name);
      const { size } = await lstat(marker);
      if (size === 0 || (size === 1 && await readFile(marker, 'utf8') === '\n')) continue;
    }
    throw new Error(`Destination directory is not empty: ${path}.`);
  }
}

export async function* walkFiles(root: string, prefix: string, checkSubdirectory?: (path: string) => void): AsyncGenerator<string> {
  const directory = join(root, prefix);
  // Latin-1 preserves directory entry bytes for strict UTF-8 decoding.
  for await (const item of await opendir(directory, { encoding: 'latin1' })) {
    let name: string;
    try { name = utf8.decode(Buffer.from(item.name, 'latin1')); }
    catch { throw new Error(`Invalid UTF-8 filename in ${directory}.`); }
    const path = `${prefix}/${name}`;
    assertRelativePath(path);
    if (item.isDirectory()) {
      checkSubdirectory?.(path);
      yield* walkFiles(root, path, checkSubdirectory);
    } else {
      if (!item.isFile()) throw new Error(`Expected a regular file at ${join(root, path)}.`);
      yield path;
    }
  }
}

export async function readJson(path: string, maxBytes: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error('Expected a regular file within the size limit.');
    const buffer = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < buffer.byteLength) {
      const { bytesRead } = await file.read(buffer, size, buffer.byteLength - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    if (size !== info.size) throw new Error('File changed while being read.');
    return JSON.parse(utf8.decode(buffer.subarray(0, size))) as unknown;
  } finally { await file.close(); }
}

export async function openReadStream(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error(`Expected a regular file at ${path}.`);
    return file.createReadStream();
  } catch (error) {
    await file.close();
    throw error;
  }
}

export async function measureFile(source: Readable, destination?: string) {
  const hash = createHash('sha256');
  let size = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  const output = destination ? createWriteStream(destination, { flags: 'wx', mode: 0o600 })
    : new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  await pipeline(source, meter, output);
  return { size, sha256: hash.digest('hex') };
}

export async function copyFileStream(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true, mode: 0o700 });
  await pipeline(await openReadStream(from), createWriteStream(to, { flags: 'wx', mode: 0o600 }));
}
