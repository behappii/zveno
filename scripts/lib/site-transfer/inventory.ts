import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from 'node:path';
import { asc, eq, and, like, or } from 'drizzle-orm';
import { z } from 'zod';
import { media, settings, type Database } from '../../../packages/db/src/index.ts';
import { assertStorageKey, type Storage } from '../../../packages/kernel/src/storage/storage.ts';
import { svgBelongs } from '../../../packages/kernel/src/themes/settings.ts';
import { PostgresThemeStore } from '../../../packages/kernel/src/themes/store-postgres.ts';
import { themeNameSchema, themeVersionSchema } from '../../../packages/theme-kit/src/manifest.ts';
import { checkDirectory, inspectPath, MAX_FILES, openReadStream, walkFiles } from './files.ts';
import { contentTypeSchema, readThemeManifest, type BundleFiles } from './manifest.ts';

const variantsSchema = z.array(z.object({
  key: z.string(),
  format: z.enum(['webp', 'avif']),
  size: z.number().int().nonnegative(),
}));
const objectValue = z.record(z.string(), z.unknown());
const savedSvgKey = z.object({ kind: z.literal('svg'), key: z.string() });
const pendingSvgKey = z.object({ key: z.string() });

type StoredObject = { key: string; contentType: string; size?: number };

export async function readObjectInventory(db: Database) {
  const objects = new Map<string, StoredObject>();
  const add = (file: StoredObject) => {
    assertStorageKey(file.key);
    contentTypeSchema.parse(file.contentType);
    const existing = objects.get(file.key);
    if (existing && (existing.contentType !== file.contentType
      || (existing.size !== undefined && file.size !== undefined && existing.size !== file.size))) {
      throw new Error(`Inconsistent stored object metadata for ${file.key}.`);
    }
    if (existing?.size === undefined) objects.set(file.key, file);
    if (objects.size >= MAX_FILES) throw new Error(`Transfer exceeds ${MAX_FILES} files including the dump.`);
  };

  const records = await db.select({ id: media.id, deleting: media.deleting, key: media.key, mime: media.mime, size: media.size, variants: media.variants })
    .from(media).orderBy(asc(media.id)).limit(MAX_FILES).catch(() => {
      throw new Error('Could not read the source media catalog.');
    });
  if (records.length === MAX_FILES) throw new Error(`Transfer exceeds ${MAX_FILES} files including the dump.`);
  for (const row of records) {
    if (row.deleting) throw new Error(`Retry removal of media #${row.id} before exporting the site.`);
    add({ key: row.key, contentType: row.mime, size: row.size });
    for (const variant of variantsSchema.parse(row.variants)) {
      add({ key: variant.key, contentType: `image/${variant.format}`, size: variant.size });
    }
  }

  const addLogo = (name: string, key: string) => {
    if (!svgBelongs(themeNameSchema.parse(name), key)) throw new Error(`Invalid SVG logo key for theme ${name}.`);
    add({ key, contentType: 'image/svg+xml' });
  };
  const saved = 'theme.settings.';
  const pending = 'theme.upload.';
  const logoSettings = await db.select({ key: settings.key, value: settings.value }).from(settings)
    .where(and(eq(settings.locale, ''), or(like(settings.key, saved + '%'), like(settings.key, pending + '%'))))
    .catch(() => { throw new Error('Could not read SVG logo settings from PostgreSQL.'); });
  for (const { key, value } of logoSettings) {
    if (key.startsWith(saved)) {
      for (const item of Object.values(objectValue.parse(value))) {
        const svg = savedSvgKey.safeParse(item);
        if (svg.success) addLogo(key.slice(saved.length), svg.data.key);
      }
    } else addLogo(key.slice(pending.length), pendingSvgKey.parse(value).key);
  }
  return objects.values();
}

export async function exportObjects(files: BundleFiles, storage: Storage, objects: Iterable<StoredObject>, diskRoot?: string) {
  for (const file of objects) {
    if (diskRoot) {
      const source = join(diskRoot, file.key);
      await checkDirectory(dirname(source), true);
      if (!(await inspectPath(source))?.isFile()) throw new Error(`Missing or invalid storage object: ${file.key}.`);
    }
    const actual = await files.copy(`objects/${file.key}`, async () => {
      try { return await storage.get(file.key); }
      catch { throw new Error(`Could not read storage object: ${file.key}.`); }
    }, file.contentType);
    if (file.size !== undefined && file.size !== actual.size) {
      throw new Error(`Stored object size differs from the media catalog: ${file.key}.`);
    }
  }
}

export async function* themeFiles(db: Database, root: string) {
  const records = await new PostgresThemeStore(db).list().catch(() => {
    throw new Error('Could not read the source theme catalog.');
  });
  for (const record of records) {
    const name = themeNameSchema.parse(record.name);
    const version = themeVersionSchema.parse(record.version);
    const directory = `${name}/${version}`;
    await checkDirectory(join(root, directory));
    const manifest = await readThemeManifest(root, name, version);
    if (!isDeepStrictEqual(manifest, record.manifest)) {
      throw new Error(`Theme manifest for ${name}@${version} differs from the theme catalog.`);
    }
    await checkDirectory(join(root, directory, 'server'));
    if (!(await inspectPath(join(root, directory, 'server/index.js')))?.isFile()) {
      throw new Error(`Missing theme entry point for ${name}@${version}.`);
    }
    const assets = await inspectPath(join(root, directory, 'assets'));
    if (assets && !assets.isDirectory()) throw new Error(`Invalid assets directory for ${name}@${version}.`);
    yield* walkFiles(root, directory);
  }
}

export async function exportThemes(files: BundleFiles, db: Database, root: string) {
  for await (const path of themeFiles(db, root)) {
    await files.copy(`themes/${path}`, () => openReadStream(join(root, path)));
  }
}
