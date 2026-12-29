import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  defaultArchiveLimits, parseExtensionManifest, verifyExtensionArchive,
  type ArchiveTrust, type ExtensionManifest, type ReleasePackage,
} from '@zveno/extension-kit';

type PackageIdentity = Pick<ReleasePackage, 'manifest' | 'sha256'>;
type StagedPackage = { manifest: ExtensionManifest; sha256: string; directory: string };

// PostgreSQL jsonb can reorder keys. The signed, byte-exact metadata stays in archive.zip.
function manifestBytes(manifest: ExtensionManifest) {
  return Buffer.from(JSON.stringify(manifest, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  }));
}

async function directory(path: string, createMode?: number) {
  if (createMode !== undefined) {
    await mkdir(path, { mode: createMode }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  const info = await lstat(path);
  if (!info.isDirectory()) throw new Error(`Ожидался каталог без ссылок: ${path}`);
  return info;
}

// The volume's parent belongs to the operator. Check each component below it
// before traversing it, including on an idempotent retry.
async function versionPath(root: string, manifest: ExtensionManifest, create = false) {
  const base = resolve(root);
  if (!root || base === dirname(base) || basename(base).toLowerCase() === 'staging') {
    throw new Error('Для пакетов нужен отдельный каталог расширений');
  }
  const kind = join(base, manifest.kind);
  const name = join(kind, manifest.name);
  for (const path of [base, kind, name]) await directory(path, create ? 0o755 : undefined);
  return join(name, manifest.version);
}

async function checkInventory(version: string, sha256: string, files: string[]) {
  // Parents are inserted before children, so a link is rejected before descent.
  const directories = new Map<string, Set<string>>();
  for (const path of files) {
    let parent = version;
    for (const part of [sha256, ...path.split('/')]) {
      const entries = directories.get(parent) ?? new Set<string>();
      entries.add(part);
      directories.set(parent, entries);
      parent = join(parent, part);
    }
  }
  for (const [path, expected] of directories) {
    await directory(path);
    const actual = await readdir(path);
    if (actual.length !== expected.size || actual.some(name => !expected.has(name))) {
      throw new Error(`Не совпадает SHA-256 версии или состав пакета: ${path}`);
    }
  }
}

async function checkFile(path: string, sha256: string, size?: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || (size === undefined
      ? info.size > defaultArchiveLimits.maxArchiveBytes : info.size !== size)) {
      throw new Error(`Неверный тип или размер файла пакета: ${path}`);
    }
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    if (hash.digest('hex') !== sha256) throw new Error(`Не совпадает SHA-256 файла пакета: ${path}`);
  } finally { await file.close(); }
}

/** Startup verifies the pinned database snapshot without publisher keys or code loading. */
export async function readReleaseDirectory(root: string, pkg: PackageIdentity): Promise<string> {
  const { sha256 } = pkg;
  if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Неверный SHA-256 пакета');
  const manifest = parseExtensionManifest(pkg.manifest);
  const version = await versionPath(root, manifest);
  const target = join(version, sha256);
  const bytes = manifestBytes(manifest);
  await checkInventory(version, sha256, ['archive.zip', 'extension.json', ...manifest.files.map(file => file.path)]);
  await checkFile(join(target, 'archive.zip'), sha256);
  await checkFile(join(target, 'extension.json'), createHash('sha256').update(bytes).digest('hex'), bytes.length);
  for (const file of manifest.files) await checkFile(join(target, file.path), file.sha256, file.size);
  return target;
}

async function stagingPath(root: string) {
  const staging = join(dirname(resolve(root)), 'staging');
  const temporary = await directory(staging, 0o700);
  const published = await directory(resolve(root));
  if (temporary.dev !== published.dev || temporary.ino === published.ino) {
    throw new Error('Для подготовки пакетов нужен отдельный каталог на том же томе');
  }
  return staging;
}

// lstat alone can resolve another spelling of a SemVer suffix on a case-insensitive volume.
async function exactEntry(path: string, optional = false) {
  const name = basename(path);
  const entries = await readdir(dirname(path));
  if (entries.includes(name)) return true;
  if (optional && !entries.some(entry => entry.toLowerCase() === name.toLowerCase())) return false;
  throw new Error('Неоднозначный путь пакета');
}

/** One marker per key on the actual volume, independent of mount name or shared staging. */
export async function checkReleaseBarrier(root: string, pkg: PackageIdentity) {
  const version = await versionPath(root, parseExtensionManifest(pkg.manifest));
  const marker = join(dirname(version), '.retiring');
  if (await exactEntry(marker, true)) throw new Error('Blocked by pending package retirement');
  return { version, marker };
}

export async function retireReleaseDirectory(root: string, pkg: PackageIdentity, confirm: () => Promise<void>): Promise<boolean> {
  const { version, marker } = await checkReleaseBarrier(root, pkg);
  const name = dirname(version);
  for (const path of [resolve(root), dirname(name), name]) await exactEntry(path);
  // Losing the DB connection can release the advisory lock while filesystem
  // work continues. Only this callback may remove the marker it created.
  await mkdir(marker, { mode: 0o700 });
  try {
    await confirm();
    // Only a missing whole version is a retry. A missing file inside it is corruption.
    if (!await exactEntry(version, true)) return false;
    await readReleaseDirectory(root, pkg);
    const staging = await stagingPath(root);
    await exactEntry(staging);
    const work = await mkdtemp(join(staging, 'retire-'));
    try {
      await rename(version, join(work, 'version'));
    } finally { await rm(work, { recursive: true, force: true }); }
    return true;
  } finally { await rmdir(marker); }
}

/** Operator only. Stage outside the application's read-only mount on the same filesystem. */
export async function stageReleasePackage(root: string, archive: Buffer, trust: ArchiveTrust): Promise<StagedPackage> {
  if (archive.length > defaultArchiveLimits.maxArchiveBytes) throw new Error('Превышен размер ZIP');
  const snapshot = Buffer.from(archive);
  const { manifest, sha256, files } = await verifyExtensionArchive(snapshot, trust);
  const version = await versionPath(root, manifest, true);
  const existing = await lstat(version).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const identity = { manifest, sha256 };
  if (existing) return { ...identity, directory: await readReleaseDirectory(root, identity) };

  const staging = await stagingPath(root);
  const work = await mkdtemp(join(staging, 'package-'));
  try {
    const staged = join(work, 'version');
    const target = join(staged, sha256);
    await mkdir(target, { recursive: true, mode: 0o755 });
    const options = { flag: 'wx', mode: 0o444, flush: true };
    await writeFile(join(target, 'archive.zip'), snapshot, options);
    await writeFile(join(target, 'extension.json'), manifestBytes(manifest), options);
    for (const [path, data] of files) {
      const file = join(target, path);
      await mkdir(dirname(file), { recursive: true, mode: 0o755 });
      await writeFile(file, data, options);
    }
    // Rename the whole nonempty version, so even competing hashes cannot both win.
    try { await rename(staged, version); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
      return { ...identity, directory: await readReleaseDirectory(root, identity) };
    }
    return { ...identity, directory: join(version, sha256) };
  } finally { await rm(work, { recursive: true, force: true }); }
}
