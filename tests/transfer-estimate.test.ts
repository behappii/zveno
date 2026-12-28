import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_FILES, MAX_MANIFEST_BYTES } from '../scripts/lib/site-transfer/files.ts';
import { estimateInventory, TransferEstimate } from '../scripts/lib/site-transfer/estimate.ts';
import { testSchema } from './helpers/database.ts';
import { createLegacySite } from './helpers/legacy-site.ts';

const header = {
  version: 1 as const, buildId: 'a'.repeat(64), modules: [], locales: ['ru'], defaultLocale: 'ru',
  postgresVersion: 170011, migrations: ['перенос'],
};

test('transfer estimate includes dump, theme, media and UTF-8 manifest without reading object bodies', () => {
  const estimate = new TransferEstimate(header);
  estimate.add('objects/b.jpg', 52, 'image/jpeg');
  estimate.add('objects/logo.svg', undefined, 'image/svg+xml');
  estimate.add('themes/test/1.0.0/тема.js', 41);
  const placeholder = '0'.repeat(64);
  const files = [
    { path: 'database.dump', size: Number.MAX_SAFE_INTEGER, sha256: placeholder },
    { path: 'objects/b.jpg', size: 52, sha256: placeholder, contentType: 'image/jpeg' },
    { path: 'objects/logo.svg', size: Number.MAX_SAFE_INTEGER, sha256: placeholder, contentType: 'image/svg+xml' },
    { path: 'themes/test/1.0.0/тема.js', size: 41, sha256: placeholder },
  ];
  const expected = Buffer.byteLength(JSON.stringify({ ...header, files }) + '\n');
  assert.deepEqual(estimate.report(), {
    files: 4, objects: 2, themeFiles: 1, knownFileBytes: 93, unknownObjectSizes: 1,
    manifestBytesUpperBound: expected, maxManifestBytes: MAX_MANIFEST_BYTES, maxFiles: MAX_FILES, fits: true,
  });
});

test('one slot is reserved for the database, and the 100,000th file still fits', () => {
  const estimate = new TransferEstimate(header);
  for (let i = 0; i < MAX_FILES - 2; i++) estimate.add('objects/' + i, 1, 'image/jpeg');
  assert.equal(estimate.report().files, MAX_FILES - 1);
  estimate.add('objects/last', 2, 'image/jpeg');
  assert.equal(estimate.report().fits, true);
  assert.throws(() => estimate.add('objects/extra', 0, 'image/jpeg'), /100000/);
});

test('manifest byte limit includes the final newline and permits exactly 32 MiB', () => {
  const estimate = new TransferEstimate(header);
  const start = estimate.report().manifestBytesUpperBound;
  for (const delta of [-1, 0, 1]) {
    const sized = new TransferEstimate({ ...header, migrations: ['x'.repeat(MAX_MANIFEST_BYTES - start + delta + Buffer.byteLength('перенос'))] });
    assert.equal(sized.report().manifestBytesUpperBound, MAX_MANIFEST_BYTES + delta);
    assert.equal(sized.report().fits, delta <= 0);
  }
});

test('live estimate counts the same stored files as a synthetic two-theme site', {
  skip: process.env.TEST_CMS_DB !== '1',
}, async (t) => {
  const { connect, url } = await testSchema(t);
  const db = connect();
  const root = await mkdtemp(join(await realpath(tmpdir()), 'zveno-estimate-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  await createLegacySite({ db, root, url });
  const themes = join(root, 'themes');
  const files = async (directory: string) => (await readdir(directory, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile());
  const objects = await files(join(root, 'uploads'));
  const published = (await files(themes)).filter(entry => !entry.parentPath.includes('/.runtime/'));
  const report = await estimateInventory(db, header, themes);
  assert.ok(objects.length > 2);
  assert.equal(report.objects, objects.length);
  assert.equal(report.themeFiles, published.length);
  assert.equal(report.files, 1 + objects.length + published.length);
  assert.equal(report.unknownObjectSizes, 1);
  let bytes = 0;
  for (const file of [...published, ...objects.filter(entry => !entry.name.endsWith('.svg'))]) {
    bytes += (await stat(join(file.parentPath, file.name))).size;
  }
  assert.equal(report.knownFileBytes, bytes);
  assert.equal(report.fits, true);
});
