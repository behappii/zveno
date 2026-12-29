import { copyFile, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReleasePackage } from '@zveno/extension-kit';
import type { publisherWorkspace } from './extension-build.ts';

export async function testCatalog(
  publisher: Awaited<ReturnType<typeof publisherWorkspace>>,
  releases: (ReleasePackage & { directory: string })[],
) {
  const dir = join(await realpath(publisher.temp), 'catalog');
  await mkdir(dir, { recursive: true });
  const publishers = [...publisher.trust.publishers.entries()].map(([name, { publicKey }]) =>
    ({ name, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) }));
  const packages = [];
  for (const { manifest, sha256, directory, grants } of releases) {
    await copyFile(join(directory, 'archive.zip'), join(dir, sha256 + '.zip'));
    const policy = async (name: string) => JSON.parse(await readFile(join('modules', manifest.name, name + '-policy.json'), 'utf8'));
    packages.push({
      sha256, grants, ...(manifest.entrypoints.service ? { service: true } : {}),
      ...(manifest.migrations.length ? { sql: true, data: await policy('data'), media: await policy('media') } : {}),
    });
  }
  const catalog = { formatVersion: 1, publishers, packages };
  await writeFile(join(dir, 'catalog.json'), JSON.stringify(catalog));
  return { dir, catalog };
}
