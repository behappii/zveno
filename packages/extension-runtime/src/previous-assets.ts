import { join } from 'node:path';
import { packageKey } from '@zveno/extension-kit';
import type { SiteRelease } from './registry.ts';
import { readReleaseDirectory } from './volume.ts';

/** Files for pages already being delivered. Never import a superseded server or renderer. */
export async function previousReleaseAssets(
  active: SiteRelease, previous: SiteRelease, root = '/data/extensions',
): Promise<ReadonlyMap<string, string>> {
  const resources = new Map<string, string>();
  if (!previous.generation || active.generation === previous.generation) return resources;
  const enabled = new Map(active.packages.filter(item => item.enabled).map(item => [packageKey(item), item]));
  for (const pkg of previous.packages) {
    const { kind, name, version, entrypoints, files, publisher, capabilities } = pkg.manifest;
    if (!pkg.enabled || kind === 'plugin' || capabilities.some(cap => !pkg.grants.includes(cap))) continue;
    const next = enabled.get(packageKey(pkg));
    if (kind === 'module' && (!next || next.manifest.publisher !== publisher
      || pkg.grants.some(cap => !next.grants.includes(cap)))) continue;
    if (kind === 'theme' && (!pkg.grants.includes('ssr') || !active.packages.some(p => p.enabled && p.manifest.kind === 'theme'))) continue;
    // A previous archive can have been retired or quarantined. No file in that
    // package may be served, and a healthy active release must still be usable.
    const dir = await readReleaseDirectory(root, pkg).catch(() => undefined);
    if (!dir) continue;
    const base = kind === 'theme' ? '/themes/' + name + '/' + version + '/'
      : '/_extensions/' + previous.generation + '/' + pkg.sha256 + '/';
    for (const { path } of files) {
      if (path.startsWith('assets/') || (kind === 'module' && (
        (entrypoints.admin && pkg.grants.includes('admin') && path.startsWith('admin/'))
        || (entrypoints.islands && pkg.grants.includes('islands') && path.startsWith('islands/') && path !== entrypoints.islands)
      ))) resources.set(base + path, join(dir, path));
    }
  }
  return resources;
}
