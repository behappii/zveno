import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash, createPublicKey } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import {
  defaultArchiveLimits, packageKey, parseReleasePackage, verifyExtensionArchive, type ArchiveTrust, type ReleasePackage,
} from '@zveno/extension-kit';
import { checkReleaseApproval, parseDataPolicy, stageReleasePackage } from '@zveno/extension-runtime';
import { parseMediaPolicy } from '@zveno/kernel/media/retained';
import { checkDirectory, readJson } from './site-transfer/files.ts';

export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value, (_, object) =>
    object && typeof object === 'object' && !Array.isArray(object)
      ? Object.fromEntries(Object.keys(object).sort().map(k => [k, object[k]]))
      : object)).digest('hex');
}

const approval = z.strictObject({
  sha256: digest,
  grants: z.array(z.string()).max(128),
  sql: z.literal(true).optional(),
  service: z.literal(true).optional(),
  data: z.unknown().optional(),
  media: z.unknown().optional(),
});
const file = z.strictObject({
  formatVersion: z.literal(1),
  publishers: z.array(z.strictObject({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    publicKey: z.string().max(4096).startsWith('-----BEGIN PUBLIC KEY-----'),
    revoked: z.boolean().optional(),
  })).max(512),
  packages: z.array(approval).max(4096),
});
export type OperatorApproval = z.infer<typeof approval>;
export type OperatorCatalog = Awaited<ReturnType<typeof readOperatorCatalog>>;

/** Local operator configuration only. No path, URL, key or policy is accepted from a web request. */
export async function readOperatorCatalog(dir: string) {
  await checkDirectory(dir);
  const data = file.parse(await readJson(join(dir, 'catalog.json'), 4 * 1024 * 1024));
  const publishers = new Map(data.publishers.map(({ name, publicKey, revoked }) =>
    [name, { publicKey: createPublicKey(publicKey), revoked }]));
  const packages = new Map(data.packages.map(record => [record.sha256, record]));
  if (publishers.size !== data.publishers.length || packages.size !== data.packages.length) {
    throw new Error('Duplicate publisher or release approval');
  }
  return { dir, publishers, packages };
}

export async function readArchive(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > defaultArchiveLimits.maxArchiveBytes) {
      throw new Error('Invalid release archive');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('Release archive changed while reading');
    return bytes.subarray(0, offset);
  } finally { await fd.close(); }
}

function lookup(catalog: OperatorCatalog, sha256: string) {
  const policy = catalog.packages.get(digest.parse(sha256));
  if (!policy) throw new Error('Unapproved package digest');
  const trust: ArchiveTrust = { publishers: catalog.publishers, expectedSha256: sha256 };
  return { policy, trust, path: join(catalog.dir, sha256 + '.zip') };
}

export async function inspectCandidate(catalog: OperatorCatalog, sha256: string) {
  const { policy, trust, path } = lookup(catalog, sha256);
  const { manifest, files } = await verifyExtensionArchive(await readArchive(path), trust);
  const entry = parseReleasePackage({ manifest, sha256, source: 'offline', enabled: true, grants: policy.grants });
  const key = packageKey(entry);
  checkReleaseApproval(entry);
  const storage = policy.data !== undefined || policy.media !== undefined
    ? { data: parseDataPolicy(policy.data), media: parseMediaPolicy(policy.media) } : undefined;
  if ((manifest.migrations.length || manifest.capabilities.includes('database')) && !storage) throw new Error('Missing storage policy for ' + key);
  if (storage && (storage.data.key !== key || storage.media.packageKey !== key)) {
    throw new Error('Wrong storage policy for ' + key);
  }
  return { key, entry, storage, policy, theme: files.get('theme.json') };
}

export type OperatorCandidate = Awaited<ReturnType<typeof inspectCandidate>>;

export async function stageCandidate(catalog: OperatorCatalog, sha256: string, root: string) {
  const { trust, path } = lookup(catalog, sha256);
  return stageReleasePackage(root, await readArchive(path), trust);
}

// The resolver deliberately ignores disabled nodes. Still reject a cycle
// here: each member would block uninstalling the other before either can run.
export function checkSavedDependencies(packages: readonly ReleasePackage[]) {
  const edges = new Map(packages.map(pkg => [packageKey(pkg), Object.keys(pkg.manifest.dependencies)]));
  const path = new Set<string>();
  function visit(key: string) {
    if (path.has(key)) throw new Error('Mandatory dependency cycle: ' + [...path, key].join(' -> '));
    const deps = edges.get(key);
    if (!deps) return;
    edges.delete(key);
    path.add(key);
    for (const dep of deps) visit(dep);
    path.delete(key);
  }
  for (const key of edges.keys()) visit(key);
}
