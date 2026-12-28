import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import test from 'node:test';

const skip = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0
  ? false
  : 'Docker Compose is unavailable';
const testPassword = 'temporary-compose-test-password';

function config(args: string[], variables?: NodeJS.ProcessEnv) {
  return spawnSync('docker', [
    'compose', '--env-file', '/dev/null', '-f', resolve('docker-compose.yml'), 'config', ...args,
  ], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...variables },
    encoding: 'utf8', timeout: 10_000,
  });
}

test('development Compose publishes PostgreSQL on loopback with the supplied password', { skip }, () => {
  for (const port of [undefined, '15432']) {
    const result = config(['--format', 'json'], { POSTGRES_PASSWORD: testPassword, POSTGRES_PORT: port });
    assert.equal(result.status, 0, result.stderr);
    const { postgres } = JSON.parse(result.stdout).services;
    assert.deepEqual(postgres.ports.map(({ host_ip, published, target }: Record<string, unknown>) => ({ host_ip, published, target })), [
      { host_ip: '127.0.0.1', published: port ?? '5432', target: 5432 },
    ]);
    assert.equal(postgres.environment.POSTGRES_PASSWORD, testPassword);
  }
});

test('development Compose requires a nonempty PostgreSQL password', { skip }, () => {
  for (const password of [undefined, '']) {
    const result = config(['--quiet'], { POSTGRES_PASSWORD: password });
    assert.ok(result.status !== null && result.status !== 0, result.stderr);
    assert.match(result.stderr, /POSTGRES_PASSWORD/);
  }
});
