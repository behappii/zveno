import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import { testSchema } from './helpers/database.ts';

test('site owner CLI requires an explicit database, administrator, matching site and current epoch', {
  skip: process.env.TEST_EXTENSION_DB !== '1',
}, async t => {
  const { url, client } = await testSchema(t);
  await runMigrations(coreMigrations, url);
  await client`INSERT INTO users (email, password_hash, role)
    VALUES ('test@example.test', 'never-log-this-hash', 'admin'), ('edit@example.test', NULL, 'editor')`;
  function cli(args: string[], database = url) {
    const result = spawnSync(process.execPath, ['--no-env-file', '--no-install', 'scripts/cms.mjs', 'extension', 'owner', ...args], {
      env: { PATH: process.env.PATH, DATABASE_URL: database }, encoding: 'utf8', timeout: 10_000,
    });
    assert.doesNotMatch(result.stdout + result.stderr, /example\.test|never-log-this-hash|postgres:|password_hash/i);
    return result;
  }
  assert.equal(cli(['show'], '').status, 1);
  const first = cli(['show']);
  assert.equal(first.status, 0, first.stderr);
  const { siteId, epoch, ownerId } = JSON.parse(first.stdout);
  assert.equal(ownerId, null);
  for (const args of [
    ['assign', randomUUID(), epoch, '1'], ['assign', siteId, randomUUID(), '1'],
    ['assign', siteId, epoch, '2'], ['assign', siteId, epoch, '01'],
    ['assign', siteId, epoch, '1.0'], ['assign', siteId, epoch], ['revoke', siteId, epoch, '1'],
  ]) assert.equal(cli(args).status, 1);
  const change = ['assign', siteId, epoch, '1'];
  const result = cli(change);
  assert.equal(result.status, 0, result.stderr);
  const owner = JSON.parse(result.stdout);
  assert.equal(owner.ownerId, 1);
  assert.notEqual(owner.epoch, epoch);
  assert.equal(cli(change).status, 1);
  assert.equal(cli(['revoke', siteId, owner.epoch]).status, 0);
  assert.equal(JSON.parse(cli(['show']).stdout).ownerId, null);
  const log = await client`SELECT actor_id FROM extension_owner_log`;
  assert.deepEqual(Array.from(log, row => row.actor_id), ['operator', 'operator']);
});
