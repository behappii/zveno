import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parsePurgeArgs, purgeSubmissions } from '../modules/cms/src/forms/retention.ts';
import { PostgresFormSubmissionStore } from '../modules/cms/src/forms/store-postgres.ts';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { siteConfig } from '../site.config.ts';
import { testSchema } from './helpers/database.ts';

test('purge is packaged in the runtime image and requires an explicit --apply', async () => {
  const dockerfile = await readFile('Dockerfile', 'utf8');
  const runtime = dockerfile.split(' AS runtime\n')[1].split('\nFROM ')[0];
  assert.match(runtime, /^COPY .*scripts\/purge-submissions\.ts .*\.\/scripts\//m);
  assert.deepEqual(parsePurgeArgs([]), { apply: false });
  assert.deepEqual(parsePurgeArgs(['--dry-run']), { apply: false });
  assert.deepEqual(parsePurgeArgs(['--apply']), { apply: true });
  assert.throws(() => parsePurgeArgs(['--dry-run', '--apply']));
  assert.throws(() => parsePurgeArgs(['--apply', '--force']));
});

test('purge affects only submissions strictly older than 90 days', {
  skip: process.env.TEST_CMS_DB !== '1',
}, async (t) => {
  const { url, client, connect } = await testSchema(t);
  await runMigrations([...siteConfig.coreMigrations, ...siteConfig.modules.flatMap(module => module.migrations ?? [])], url);
  const store = new PostgresFormSubmissionStore(connect());
  const now = new Date('2026-04-01T12:00:00.000Z');
  const cutoff = '2026-01-01T12:00:00.000Z';
  await client`
    INSERT INTO form_submissions (form_key, locale, name, email, message, nonce_hash, created_at)
    SELECT 'contact', 'ru', 'Fixture', 'test@example.test', 'Example', repeat((offset_ms + 1)::text, 64),
           ${cutoff}::timestamptz + offset_ms * interval '1 millisecond'
    FROM generate_series(-1, 1) AS offset_ms`;
  const remaining = async () => (await client`SELECT created_at FROM form_submissions ORDER BY created_at`)
    .map(row => row.created_at.toISOString());
  assert.deepEqual(await purgeSubmissions({ store, now, apply: false }), { cutoff, matched: 1, deleted: 0, dryRun: true });
  assert.equal((await remaining()).length, 3);
  assert.deepEqual(await purgeSubmissions({ store, now, apply: true }), { cutoff, matched: 1, deleted: 1, dryRun: false });
  assert.deepEqual(await remaining(), [cutoff, '2026-01-01T12:00:00.001Z']);
  assert.deepEqual(await purgeSubmissions({ store, now, apply: true }), { cutoff, matched: 0, deleted: 0, dryRun: false });
});
