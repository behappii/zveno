import { mkdir, mkdtemp, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { createStorage } from '@zveno/kernel/storage/factory';
import { S3Storage } from '@zveno/kernel/storage/s3';
import {
  acquireImportLock, assertEmptyDatabase, assertPgTools, dumpDatabase, openTransferDatabase, readMigrations, restoreDatabase, verifyDump,
} from './lib/site-transfer/database.ts';
import {
  assertEmptyDirectory, assertSeparatePaths, checkDirectory, copyFileStream, inspectPath, measureFile, openReadStream,
} from './lib/site-transfer/files.ts';
import { estimateInventory } from './lib/site-transfer/estimate.ts';
import { exportObjects, exportThemes, readObjectInventory } from './lib/site-transfer/inventory.ts';
import {
  BundleFiles, DUMP_FILE, readManifest, verifyBundle, writeManifest, type Manifest,
} from './lib/site-transfer/manifest.ts';
import { assertCompatibleBuild, assertMigrationJournal, inspectBuild } from './lib/site-transfer/site.ts';

function transferSettings(bundle: string) {
  const env = readRuntimeEnv();
  const themes = resolve(env.themesDir);
  const uploads = env.storage.kind === 'disk' ? resolve(env.storage.uploadsDir) : undefined;
  assertSeparatePaths(uploads ? [bundle, themes, uploads] : [bundle, themes]);
  if (env.builtinThemeDir) assertSeparatePaths([bundle, resolve(env.builtinThemeDir)]);
  return { env, themes, uploads, storage: createStorage(env.storage) };
}

// A live inventory cannot replace the final checks on a quiescent export.
export async function estimateSite() {
  const env = readRuntimeEnv();
  const build = await inspectBuild();
  const database = await openTransferDatabase(env.databaseUrl);
  try {
    const migrations = await readMigrations(database.client);
    assertMigrationJournal(migrations, build.migrationIds);
    const [db] = await database.client<{ bytes: string }[]>`SELECT pg_database_size(current_database())::text AS bytes`;
    const report = await estimateInventory(database.db, {
      version: 1, ...build.metadata, postgresVersion: database.version, migrations,
    }, resolve(env.themesDir));
    return { ...report, databaseBytesOnDisk: Number(db.bytes) };
  } finally { await database.close(); }
}

export async function exportSite(directory: string, options: { quiet?: boolean } = {}) {
  const target = resolve(directory);
  if (await inspectPath(target)) throw new Error(`Export destination already exists: ${target}.`);
  await checkDirectory(dirname(target));
  const { env, themes, uploads, storage } = transferSettings(target);
  if (uploads) await checkDirectory(uploads, true);
  await checkDirectory(themes, true);
  const build = await inspectBuild();
  await assertPgTools('pg_dump');
  const database = await openTransferDatabase(env.databaseUrl);
  let staged: string | undefined;
  try {
    const migrations = await readMigrations(database.client);
    assertMigrationJournal(migrations, build.migrationIds);
    const objects = await readObjectInventory(database.db);
    staged = await mkdtemp(join(dirname(target), '.zveno-export-'));
    await mkdir(join(staged, 'objects'), { mode: 0o700 });
    await mkdir(join(staged, 'themes'), { mode: 0o700 });
    const files = new BundleFiles(staged);
    const dump = join(staged, DUMP_FILE);
    await dumpDatabase(dump, database.env);
    files.add({ path: DUMP_FILE, ...await measureFile(await openReadStream(dump)) });
    await exportObjects(files, storage, objects, uploads);
    await exportThemes(files, database.db, themes);
    const manifest: Manifest = {
      version: 1, ...build.metadata, postgresVersion: database.version, migrations, files: files.entries,
    };
    await writeManifest(staged, manifest);
    // Reserve the absent destination before atomically publishing the complete neighbour.
    await mkdir(target, { mode: 0o700 });
    try { await rename(staged, target); }
    catch (error) {
      await rmdir(target);
      throw error;
    }
    staged = undefined;
    if (!options.quiet) console.log(`Exported site to ${target}.`);
  } finally {
    try { if (staged) await rm(staged, { recursive: true, force: true }); }
    finally { await database.close(); }
  }
}

export async function importSite(directory: string, mode: '--check' | '--apply') {
  const source = resolve(directory);
  const manifest = await readManifest(source);
  await verifyBundle(source, manifest);
  assertCompatibleBuild(manifest, await inspectBuild());
  const { env, themes, uploads, storage } = transferSettings(source);
  const dump = join(source, DUMP_FILE);
  await assertPgTools('pg_restore');
  await verifyDump(dump);

  const database = await openTransferDatabase(env.databaseUrl);
  try {
    if (mode === '--apply') await acquireImportLock(database.client);
    await assertEmptyDatabase(database.client);
    await checkStorageTarget(themes, uploads, storage, env.storage.kind === 's3' ? env.storage.bucket : undefined);
    if (mode === '--check') {
      console.log(`Transfer bundle and destination passed checks: ${source}.`);
      return;
    }
    await applyBundle(source, manifest, { themes, uploads, storage, env }, database);
  } finally { await database.close(); }
}

async function checkStorageTarget(themes: string, uploads: string | undefined, storage: ReturnType<typeof createStorage>, bucket?: string) {
  await assertEmptyDirectory(themes);
  if (uploads) await assertEmptyDirectory(uploads);
  if (storage instanceof S3Storage) {
    const empty = await storage.isEmpty().catch(() => {
      throw new Error(`Could not check the S3 destination bucket ${bucket}.`);
    });
    if (!empty) throw new Error(`Destination S3 bucket is not empty: ${bucket}.`);
  }
}

async function applyBundle(
  source: string,
  manifest: Manifest,
  { env, themes, uploads, storage }: ReturnType<typeof transferSettings>,
  database: Awaited<ReturnType<typeof openTransferDatabase>>,
) {
  const objectTarget = env.storage.kind === 's3' ? `S3 bucket ${env.storage.bucket}` : uploads;
  let current = source;
  try {
    for (const file of manifest.files) {
      database.assertConnection();
      current = file.path;
      if (file.path.startsWith('themes/')) {
        await copyFileStream(join(source, file.path), join(themes, file.path.slice('themes/'.length)));
      } else if (file.contentType) {
        const stream = await openReadStream(join(source, file.path));
        try { await storage.put(file.path.slice('objects/'.length), stream, { contentType: file.contentType }); }
        finally { stream.destroy(); }
      }
    }
    current = DUMP_FILE;
    database.assertConnection();
    await restoreDatabase(join(source, DUMP_FILE), database.env);
  } catch {
    throw new Error(`Import failed at ${current}. Files may remain in ${themes} and ${objectTarget}. Use a clean destination for a retry.`);
  }
  console.log(`Restored site from ${source}.`);
}
