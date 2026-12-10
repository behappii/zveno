import { mkdir, opendir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { assertStorageKey } from '../../../packages/kernel/src/storage/storage.ts';
import { themeManifestSchema, themeNameSchema, themeVersionSchema } from '../../../packages/theme-kit/src/manifest.ts';
import {
  assertRelativePath, checkDirectory, MAX_FILES, MAX_MANIFEST_BYTES, measureFile, openReadStream, readJson, walkFiles,
} from './files.ts';

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identifier = z.string().min(1);
export const contentTypeSchema = z.string().max(255).regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/);
const fileSchema = z.strictObject({
  path: z.string(),
  size: z.number().int().nonnegative(),
  sha256: hash,
  contentType: contentTypeSchema.optional(),
});
const manifestSchema = z.strictObject({
  version: z.literal(1),
  buildId: hash,
  modules: z.array(z.strictObject({ name: identifier, version: identifier })),
  locales: z.array(identifier).min(1),
  defaultLocale: identifier,
  postgresVersion: z.number().int().min(170000).max(179999),
  migrations: z.array(identifier),
  files: z.array(fileSchema).min(1).max(MAX_FILES),
});

export type Manifest = z.infer<typeof manifestSchema>;
export type ManifestFile = z.infer<typeof fileSchema>;

export const DUMP_FILE = 'database.dump';
const MANIFEST_FILE = 'manifest.json';

export async function readManifest(root: string) {
  await checkDirectory(root);
  try {
    const parsed = manifestSchema.safeParse(await readJson(join(root, MANIFEST_FILE), MAX_MANIFEST_BYTES));
    if (!parsed.success) {
      const problem = parsed.error.issues[0];
      throw new Error(`${problem.path.join('.') || 'root'}: ${problem.message}`);
    }
    const manifest = parsed.data;
    if (!manifest.locales.includes(manifest.defaultLocale)
      || new Set(manifest.locales).size !== manifest.locales.length
      || new Set(manifest.modules.map(({ name }) => name)).size !== manifest.modules.length
      || new Set(manifest.migrations).size !== manifest.migrations.length) {
      throw new Error('Invalid or duplicate site configuration values.');
    }
    return manifest;
  } catch (error) {
    throw new Error(`Invalid or missing ${MANIFEST_FILE} in ${root}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function readThemeManifest(root: string, name: string, version: string) {
  const path = join(root, name, version, 'theme.json');
  try {
    const manifest = themeManifestSchema.parse(await readJson(path, MAX_MANIFEST_BYTES));
    if (manifest.name !== name || manifest.version !== version) throw new Error('Name or version does not match.');
    return manifest;
  } catch (error) {
    throw new Error(`Invalid theme manifest at ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function verifyBundle(root: string, manifest: Manifest) {
  const files = new Map<string, ManifestFile>();
  const themes = new Map<string, { name: string; version: string }>();

  for (const file of manifest.files) {
    assertRelativePath(file.path);
    if (files.has(file.path)) throw new Error(`Duplicate transfer path: ${file.path}.`);
    files.set(file.path, file);
    if (file.path.startsWith('objects/')) {
      assertStorageKey(file.path.slice('objects/'.length));
      if (!file.contentType) throw new Error(`Missing content type for ${file.path}.`);
    } else {
      if (file.contentType !== undefined) throw new Error(`Unexpected content type for ${file.path}.`);
      if (file.path.startsWith('themes/')) {
        const [, name, version, themeFile] = file.path.split('/');
        if (!themeFile || !themeNameSchema.safeParse(name).success || !themeVersionSchema.safeParse(version).success) {
          throw new Error(`Invalid theme path: ${file.path}.`);
        }
        themes.set(`themes/${name}/${version}`, { name, version });
      } else if (file.path !== DUMP_FILE) throw new Error(`Unexpected transfer file: ${file.path}.`);
    }
  }
  if (!files.has(DUMP_FILE)) throw new Error(`Missing ${DUMP_FILE} in ${MANIFEST_FILE}.`);
  for (const prefix of themes.keys()) {
    if (!files.has(`${prefix}/theme.json`) || !files.has(`${prefix}/server/index.js`)) {
      throw new Error(`Incomplete theme bundle in ${prefix}.`);
    }
    if (files.has(`${prefix}/assets`)) throw new Error(`Expected an assets directory in ${prefix}.`);
  }
  for await (const item of await opendir(root)) {
    if ((item.name === DUMP_FILE || item.name === MANIFEST_FILE) && item.isFile()) continue;
    if ((item.name === 'objects' || item.name === 'themes') && item.isDirectory()) continue;
    throw new Error(`Unexpected transfer entry at ${join(root, item.name)}.`);
  }
  const found = new Set<string>();
  const verify = async (path: string) => {
    const expected = files.get(path);
    if (!expected) throw new Error(`Unexpected transfer file: ${path}.`);
    const actual = await measureFile(await openReadStream(join(root, path)));
    if (actual.size !== expected.size || actual.sha256 !== expected.sha256) {
      throw new Error(`Checksum or size mismatch for ${path}.`);
    }
    found.add(path);
  };
  await verify(DUMP_FILE);
  const paths = [...files.keys()].sort();
  for (const directory of ['objects', 'themes']) {
    await checkDirectory(join(root, directory));
    for await (const path of walkFiles(root, directory, (entry) => {
      if (files.has(entry) || !hasFilesBelow(paths, entry)) throw new Error(`Unexpected transfer directory: ${entry}.`);
    })) await verify(path);
  }
  for (const path of files.keys()) {
    if (!found.has(path)) throw new Error(`Missing transfer file: ${path}.`);
  }
  for (const { name, version } of themes.values()) {
    await readThemeManifest(join(root, 'themes'), name, version);
  }
}

function hasFilesBelow(paths: string[], directory: string) {
  const prefix = directory + '/';
  let low = 0;
  let high = paths.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (paths[middle] < prefix) low = middle + 1;
    else high = middle;
  }
  return paths[low]?.startsWith(prefix);
}

export async function writeManifest(root: string, manifest: Manifest) {
  const data = JSON.stringify(manifest) + '\n';
  if (Buffer.byteLength(data) > MAX_MANIFEST_BYTES) throw new Error('Transfer manifest exceeds 32 MiB.');
  await writeFile(join(root, MANIFEST_FILE), data, { mode: 0o600, flag: 'wx' });
}

export class BundleFiles {
  readonly entries: ManifestFile[] = [];

  constructor(private readonly root: string) {}

  add(file: ManifestFile) {
    if (this.entries.length >= MAX_FILES) throw new Error('Transfer contains too many files.');
    assertRelativePath(file.path);
    this.entries.push(fileSchema.parse(file));
  }

  async copy(path: string, source: () => Readable | Promise<Readable>, contentType?: string) {
    if (this.entries.length >= MAX_FILES) throw new Error('Transfer contains too many files.');
    assertRelativePath(path);
    const destination = join(this.root, path);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    const measured = await measureFile(await source(), destination);
    this.add({ path, ...measured, ...(contentType === undefined ? {} : { contentType }) });
    return measured;
  }
}
