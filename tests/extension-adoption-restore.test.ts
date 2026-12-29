import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runMigrations } from '@zveno/db/migrate';
import { siteMigrationPlan } from '../scripts/migrate.ts';
import { inspectSource, type previewAdoption } from '../scripts/adopt-site.ts';
import { localDockerEnv } from '../scripts/lib/compose-project.ts';
import { assertEmptyDatabase, openTransferDatabase } from '../scripts/lib/site-transfer/database.ts';
import { readManifest } from '../scripts/lib/site-transfer/manifest.ts';
import { siteConfig } from '../site.config.ts';
import { buildFixture } from './helpers/extension-build.ts';
import { testCatalog } from './helpers/extension-catalog.ts';
import { createLegacySite, openLegacySite } from './helpers/legacy-site.ts';

const image = process.env.TEST_ADOPTION_IMAGE;
const persistentTables = [
  'users', 'settings', 'themes', 'media', 'entries', 'revisions', 'redirects', 'form_submissions',
  '_zveno_migrations', 'extension_site',
];
type Database = Awaited<ReturnType<typeof openTransferDatabase>>;

async function snapshot({ client }: Database, tables: string[]) {
  const hashes: Record<string, string> = {};
  for (const table of tables) {
    const rows = await client<{ contents: string }[]>`SELECT to_jsonb(t)::text AS contents FROM ${client(table)} AS t ORDER BY 1`;
    hashes[table] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  }
  return hashes;
}

async function fileHashes(root: string) {
  const files = await readdir(root, { recursive: true, withFileTypes: true });
  const paths = files.filter(file => !file.isDirectory())
    .map(file => join(file.parentPath, file.name).slice(root.length + 1)).sort();
  return Promise.all(paths.map(async path => [path, createHash('sha256').update(await readFile(join(root, path))).digest('hex')]));
}

async function assertLegacyPages(database: Database, root: string, svgUrl: string) {
  const app = await openLegacySite(database.db, root);
  try {
    const ru = await app.inject('/blog/legacy-release');
    assert.equal(ru.statusCode, 200);
    assert.ok(ru.body.includes('Контрольная публикация') && ru.body.includes(svgUrl));
    const en = await app.inject('/en/blog/legacy-release');
    assert.equal(en.statusCode, 200);
    assert.ok(en.body.includes('Legacy publication'));
    const redirect = await app.inject('/blog/legacy-release-v0');
    assert.equal(redirect.statusCode, 301);
    assert.equal(redirect.headers.location, '/blog/legacy-release');
    assert.equal((await app.inject(svgUrl)).statusCode, 200);
  } finally {
    await app.close();
  }
}

test('operator adopts an N1 site and restores the v1 backup on an empty installation', { skip: !image }, async t => {
  assert.ok(image);
  const dockerEnv = localDockerEnv({
    HOME: process.env.HOME, PATH: process.env.PATH, DOCKER_HOST: process.env.DOCKER_HOST,
    DOCKER_CONTEXT: process.env.DOCKER_CONTEXT, DOCKER_CONFIG: process.env.DOCKER_CONFIG,
  });
  const prefix = 'zveno-adoption-' + randomUUID();
  const pg = prefix + '-pg';
  const source = prefix + '-source';
  const restored = prefix + '-restore';
  const password = randomBytes(32).toString('hex');
  const url = (db: string, port = '5432') => `postgres://zveno:${password}@127.0.0.1:${port}/${db}`;
  const root = await mkdtemp(join(await realpath(tmpdir()), 'zveno-adoption-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const containers: string[] = [];
  t.after(() => {
    if (containers.length) docker('rm', '-fv', ...containers.reverse());
  });

  function run(args: string[]) {
    const result = spawnSync('docker', args, { env: dockerEnv, encoding: 'utf8', timeout: 30_000 });
    if (result.error) throw new Error(`Docker ${args[0]} did not complete.`);
    return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim().replaceAll(password, '[redacted]') };
  }
  function docker(...args: string[]) {
    const result = run(args);
    assert.equal(result.status, 0, `Docker ${args[0]} failed: ${result.stderr}`);
    return result.stdout;
  }
  function json<T>(...args: string[]): T {
    const output = docker(...args);
    try { return JSON.parse(output); }
    catch { throw new Error('Expected one JSON report on stdout.'); }
  }
  function start(name: string, ...args: string[]) {
    docker('run', '-d', '--pull', 'never', '--name', name, '--tmpfs', '/var/lib/postgresql/data', ...args);
    containers.push(name);
  }
  function copyTo(path: string, container: string, target: string) {
    docker('cp', path, `${container}:${target}`);
    docker('exec', '--user', 'root', container, 'chown', '-R', 'bun:bun', target);
  }
  const cmsInput = (container: string, ...args: string[]) => [
    'exec', container, 'bun', '--no-env-file', '--no-install', 'scripts/cms.mjs', ...args,
  ];
  const adopt = (...args: string[]) => cmsInput(source, 'extension', 'adopt', ...args);
  function rejected(args: string[], message: RegExp) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }

  start(pg, '-p', '127.0.0.1::5432', '-e', 'POSTGRES_USER=zveno',
    '-e', 'POSTGRES_DB=original', '-e', 'POSTGRES_PASSWORD=' + password, '--', 'postgres:17-alpine');
  const deadline = Date.now() + 15_000;
  while (run(['exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'zveno', '-d', 'original']).status !== 0) {
    assert.ok(Date.now() < deadline, 'Disposable PostgreSQL did not become ready.');
    await delay(250);
  }
  docker('exec', pg, 'createdb', '-U', 'zveno', 'restored');
  const address = docker('port', pg, '5432/tcp');
  const port = /^127\.0\.0\.1:(\d+)$/.exec(address)?.[1];
  assert.ok(port, 'Disposable PostgreSQL must bind to loopback.');
  const originalDb = await openTransferDatabase(url('original', port));
  t.after(originalDb.close);
  const targetDb = await openTransferDatabase(url('restored', port));
  t.after(targetDb.close);
  await assertEmptyDatabase(originalDb.client);
  await assertEmptyDatabase(targetDb.client);

  for (const [container, db] of [[source, 'original'], [restored, 'restored']]) {
    start(container, '--network', 'container:' + pg, '-e', 'DATABASE_URL=' + url(db),
      '-e', 'PUBLIC_ORIGIN=http://127.0.0.1:3000', '-e', 'STORAGE=disk',
      '-e', 'BUILTIN_THEME_DIR=', '-e', 'THEME_PIN=', '-e', 'EXTENSIONS_DIR=/data/extensions', '--', image, 'sleep', 'infinity');
  }
  const legacy = join(root, 'legacy');
  const fixture = await createLegacySite({ db: originalDb.db, url: url('original', port), root: legacy });
  const sourcePlan = siteMigrationPlan(siteConfig);
  await runMigrations(sourcePlan.migrations, url('original', port), { backfills: sourcePlan.backfills });
  await originalDb.client`UPDATE settings SET value = value || '{"$pinned":["logo"]}'::jsonb WHERE key = 'theme.settings.default'`;
  for (const directory of ['uploads', 'themes']) copyTo(join(legacy, directory) + '/.', source, '/data/' + directory);

  const original = await snapshot(originalDb, persistentTables);
  const sessions = await snapshot(originalDb, ['sessions']);
  const sourceConfig = { db: originalDb.db, site: siteConfig, themes: join(legacy, 'themes'), project: resolve('.') };
  const approved = await inspectSource(sourceConfig);
  const inventory = json<Awaited<ReturnType<typeof inspectSource>>>(...adopt('--inspect'));
  assert.equal(inventory.sourceHash, approved.sourceHash);
  assert.equal(inventory.activeTheme, 'plain');
  assert.equal(inventory.generation, null);

  const publisher = await buildFixture(t);
  const releases = await Promise.all(['modules/cms', 'packages/theme-plain', 'packages/theme-default'].map(publisher.publish));
  const { dir } = await testCatalog(publisher, releases);
  const backup = '/tmp/v1';
  const catalog = '/tmp/catalog';
  const approve = async (sourceHash: string) => {
    await writeFile(join(dir, 'adoption.json'), JSON.stringify({
      formatVersion: 1, sources: [{ sourceHash, packages: releases.map(release => release.sha256) }],
    }));
    copyTo(dir + '/.', source, catalog);
  };
  const pinnedDir = join(legacy, 'themes/default', releases[2].manifest.version);
  await approve((await inspectSource({ ...sourceConfig, pinnedDir })).sourceHash);
  rejected(adopt('--check', catalog), /unrecognized source/i);
  assert.deepEqual(await snapshot(originalDb, persistentTables), original);
  await assertLegacyPages(originalDb, legacy, fixture.svgUrl);

  await approve(approved.sourceHash);
  const plan = json<Awaited<ReturnType<typeof previewAdoption>>>(...adopt('--check', catalog));
  assert.deepEqual(plan.packages.filter(pkg => pkg.enabled).map(pkg => pkg.key).sort(), ['module/cms', 'theme/plain']);
  const apply = (digest: string) => adopt('--apply', catalog, '--confirm', digest, '--backup', backup);
  rejected(apply('f'.repeat(64)), /confirmation/i);
  for (const target of ['/data/extensions/backup', '/data/staging/backup', '/tmp/catalog/backup']) {
    rejected(adopt('--apply', catalog, '--confirm', plan.digest, '--backup', target), /overlap|separate/i);
    assert.equal(json<typeof inventory>(...adopt('--inspect')).generation, null);
  }
  docker('exec', source, 'sh', '-ec', 'test ! -e /tmp/v1 && test -z "$(ls -A /data/extensions)"');
  assert.deepEqual(await snapshot(originalDb, persistentTables), original);
  assert.equal((await originalDb.client`SELECT 1 FROM extension_generations`).length, 0);

  const accepted = json<{ generation: string; changed: boolean }>(...apply(plan.digest));
  assert.ok(accepted.generation);
  assert.equal(accepted.changed, true);
  assert.deepEqual(json(...apply(plan.digest)), { generation: accepted.generation, changed: false });
  assert.equal(json<typeof inventory>(...adopt('--inspect')).generation, accepted.generation);
  assert.deepEqual(await snapshot(originalDb, persistentTables), original);

  docker('cp', `${source}:${backup}`, join(root, 'v1'));
  const manifest = await readManifest(join(root, 'v1'));
  assert.equal(manifest.version, 1);
  assert.equal(manifest.buildId, inventory.buildId);
  assert.ok(manifest.files.some(file => file.contentType === 'image/svg+xml'));
  assert.ok(manifest.files.some(file => file.contentType === 'image/jpeg'));
  copyTo(join(root, 'v1'), restored, backup);
  docker(...cmsInput(restored, 'import', backup, '--check'));
  await assertEmptyDatabase(targetDb.client);
  docker('exec', restored, 'sh', '-ec', 'test -z "$(ls -A /data/uploads)" && test -z "$(ls -A /data/themes)"');
  docker(...cmsInput(restored, 'import', backup, '--apply'));

  assert.deepEqual(await snapshot(targetDb, persistentTables), original);
  assert.equal((await targetDb.client`SELECT 1 FROM extension_generations`).length, 0);
  assert.equal((await targetDb.client`SELECT 1 FROM sessions`).length, 0);
  const [restoredEntry] = await targetDb.client<{ opaque: boolean }[]>`
    SELECT jsonb_path_exists(blocks, '$[*] ? (@.type == "rich-text" && @.version == 99)') AS opaque
      FROM entries WHERE id = ${fixture.ruId}`;
  assert.equal(restoredEntry.opaque, true);
  assert.ok((await targetDb.client`SELECT 1 FROM revisions WHERE entry_id = ${fixture.ruId}`).length > 1);

  const restoredFiles = join(root, 'restored');
  const sourceFiles = join(root, 'source');
  await mkdir(restoredFiles);
  await mkdir(sourceFiles);
  for (const directory of ['uploads', 'themes']) {
    const expected = await fileHashes(join(legacy, directory));
    docker('cp', `${restored}:/data/${directory}`, join(restoredFiles, directory));
    assert.deepEqual(await fileHashes(join(restoredFiles, directory)), expected);
    docker('cp', `${source}:/data/${directory}`, join(sourceFiles, directory));
    assert.deepEqual(await fileHashes(join(sourceFiles, directory)), expected);
  }
  await assertLegacyPages(targetDb, restoredFiles, fixture.svgUrl);
  await assertLegacyPages(originalDb, sourceFiles, fixture.svgUrl);
  assert.deepEqual(await snapshot(originalDb, persistentTables), original);
  assert.deepEqual(await snapshot(originalDb, ['sessions']), sessions);
});
