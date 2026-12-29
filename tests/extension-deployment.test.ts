import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const available = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
test('only the operator can write the extension volume and access the staging area', { skip: !available }, () => {
  const result = spawnSync('docker', ['compose', '--env-file', '/dev/null', '-f', 'compose.deploy.yml',
    '--profile', 'ops', 'config', '--format', 'json'], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PUBLIC_ORIGIN: 'https://example.test',
      POSTGRES_PASSWORD: 'test', ZVENO_OWNER_PASSWORD: 'test', ZVENO_APP_PASSWORD: 'test', REQUEST_TOKEN_SECRET: 'test' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const { app, operator } = JSON.parse(result.stdout).services;
  type Volume = { source: string; target: string; read_only?: boolean; volume?: { subpath?: string } };
  const mounts: Volume[] = app.volumes.filter((v: Volume) => v.source === 'releases');
  assert.equal(mounts.length, 1);
  assert.equal(mounts[0].target, '/data/extensions');
  assert.equal(mounts[0].read_only, true);
  assert.equal(mounts[0].volume?.subpath, 'extensions');
  assert.ok(operator.volumes.some((v: Volume) => v.source === 'releases' && v.target === '/data' && !v.read_only));
});
