import defaultManifest from '../packages/theme-default/theme.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';

const packagePath = resolve('package.json');
const devPath = resolve('scripts/dev.ts');
const seedPath = resolve('scripts/seed.ts');

async function listenOnLoopback() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { server, port: String(address.port) };
}

async function fixture(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'zveno-dev-start-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  const bin = join(cwd, 'bin');
  const scripts = join(cwd, 'scripts');
  const envFile = join(cwd, '.env');
  await mkdir(bin);
  await mkdir(scripts);
  await symlink(process.execPath, join(bin, 'bun'));
  await symlink(devPath, join(scripts, 'dev.ts'));
  await symlink(packagePath, join(cwd, 'package.json'));
  await writeFile(join(cwd, 'docker-compose.yml'), '# Compose is replaced by a test double\n');
  await writeFile(join(bin, 'docker'), `#!/bin/sh
set -eu
case "$*" in
  "context inspect "*)
    printf '%s\\n' "$DOCKER_ENDPOINT"
    ;;
  *" config --format json")
    printf '%s\\n' '{"name":"test","volumes":{"zveno-postgres":{"name":"test_zveno-postgres"}}}'
    ;;
  *" ps -a -q"*)
    test -z "$FOREIGN_CONTAINER" || echo 'old-container'
    ;;
  *"inspect "*)
    printf '%s\\n' "$FOREIGN_CONTAINER"
    ;;
  "volume ls "*)
    test -z "$ORPHAN_VOLUME" || echo 'test_zveno-postgres'
    ;;
  *" up -d --wait postgres")
    # Refuse to let an older script continue to a real database.
    test -f dist/islands/manifest.json || exit 21
    printf 'compose %s %s\\n' "$POSTGRES_PORT" "$POSTGRES_PASSWORD" >> calls
    ;;
  *) exit 20 ;;
esac
`, { mode: 0o700 });
  const steps = {
    'build-theme': `
      mkdirSync('dist/themes/default/${defaultManifest.version}', { recursive: true });
      if (process.argv.length === 2 || process.argv.includes('--install')) {
        const installed = join(process.env.THEMES_DIR || 'themes', 'default', '${defaultManifest.version}');
        rmSync(installed, { recursive: true, force: true });
        mkdirSync(installed, { recursive: true });
      }
    `,
    'build-admin': 'mkdirSync("dist/admin", { recursive: true }); writeFileSync("dist/admin/index.html", "admin");',
    'build-islands': 'mkdirSync("dist/islands", { recursive: true }); writeFileSync("dist/islands/manifest.json", "{}");',
    migrate: '',
    seed: "appendFileSync('seed-passwords', process.env.DEV_SEED_PASSWORD + '\\n');",
    server: `
      if (!process.execArgv.includes('--no-install')) process.exit(23);
      for (const asset of [process.env.BUILTIN_THEME_DIR, 'dist/admin/index.html', 'dist/islands/manifest.json']) {
        if (!existsSync(asset)) process.exit(22);
      }
      if (process.env.PORT_TAKEN_DURING_BUILD) {
        process.send?.('server_port_in_use');
        process.exit(1);
      }
      process.send?.('server_started');
    `,
  };
  for (const [step, code] of Object.entries(steps)) {
    await writeFile(join(scripts, step + '.ts'), `
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const step = ${JSON.stringify(step)};
appendFileSync('calls', step + '\\n');
if (step === 'migrate') appendFileSync('target', process.env.DATABASE_URL + '\\n');
if (process.env.LINK_CHANGED === step) {
  mkdirSync('.zveno', { mode: 0o700 });
  writeFileSync('.zveno/modules.json', JSON.stringify([{ name: 'new', directory: join(process.cwd(), 'neighbor') }]), { mode: 0o600 });
}
if (process.env.FAIL_STEP === step) process.exit(23);
if (process.env.WAIT_STEP === step) {
  process.once('SIGTERM', () => {
    appendFileSync('calls', 'stop ' + step + '\\n');
    setTimeout(() => process.exit(0), 100);
  });
  writeFileSync('waiting', step);
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
${code}
`);
  }

  const { server, port } = await listenOnLoopback();
  await new Promise<void>(resolve => server.close(() => resolve()));
  const childEnv = (env: NodeJS.ProcessEnv) => ({
    PATH: bin + ':/usr/bin:/bin', FOREIGN_CONTAINER: '', ORPHAN_VOLUME: '', DOCKER_ENDPOINT: 'unix:///var/run/docker.sock', PORT: port, ...env,
  });
  return {
    cwd,
    port,
    envFile,
    run(args: string[] = [], env: NodeJS.ProcessEnv = {}) {
      const result = spawnSync(process.execPath, ['run', 'dev', ...args], {
        cwd,
        env: childEnv(env),
        encoding: 'utf8',
        timeout: 15_000,
      });
      return { status: result.status, output: result.stdout + result.stderr };
    },
    start(args: string[], env: NodeJS.ProcessEnv) {
      const child = spawn(process.execPath, ['scripts/dev.ts', ...args], {
        cwd,
        env: childEnv(env),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
      child.stderr.setEncoding('utf8').on('data', chunk => { output += chunk; });
      const finished = new Promise<{ code: number | null; output: string }>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', code => resolve({ code, output }));
      });
      function stop() {
        if (child.pid && child.exitCode === null && child.signalCode === null) process.kill(-child.pid, 'SIGTERM');
      }
      t.after(stop);
      return { finished, stop };
    },
    calls: () => readFile(join(cwd, 'calls'), 'utf8'),
    target: () => readFile(join(cwd, 'target'), 'utf8'),
  };
}

test('dev detects an occupied HTTP port before writing .env, building or touching the database', async t => {
  const f = await fixture(t);
  const { server, port } = await listenOnLoopback();
  t.after(() => { server.close(); });
  const result = f.run([], { PORT: port });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, new RegExp('port ' + port + '.*already in use', 'i'));
  assert.match(result.output, /Ctrl\+C/);
  assert.doesNotMatch(result.output, /Admin:|Demo login:/);
  await assert.rejects(f.calls(), { code: 'ENOENT' });
  await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
});

test('dev does not announce the admin panel or demo login if the server fails to start', async t => {
  const f = await fixture(t);
  const result = f.run([], { FAIL_STEP: 'server' });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /server failed/);
  assert.doesNotMatch(result.output, /Admin:|Demo login:/);
});

test('dev still explains a port conflict if another process starts during the build', async t => {
  const f = await fixture(t);
  const result = f.run([], { PORT_TAKEN_DURING_BUILD: '1' });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, new RegExp('port ' + f.port + '.*already in use', 'i'));
  assert.doesNotMatch(result.output, /Admin:|Demo login:/);
});

test('dev evaluates the site after validation with the same environment as the server', async t => {
  const f = await fixture(t);
  const script = join(f.cwd, 'scripts/dev.ts');
  await unlink(script);
  await copyFile(devPath, script);
  for (const dir of ['node_modules', 'scripts/lib']) await symlink(resolve(dir), join(f.cwd, dir), 'dir');
  await writeFile(join(f.cwd, 'site.config.ts'), `
    if (process.env.NODE_ENV !== 'development' || process.env.DATABASE_URL !== process.env.DEV_DATABASE_URL) {
      throw new Error('Unexpected config environment');
    }
    export const siteConfig = { modules: [{ public: {} }] };
  `);
  const rejected = f.run(['--external-db']);
  assert.match(rejected.output, /DEV_DATABASE_URL must contain/);
  const result = f.run(['--external-db'], { DEV_DATABASE_URL: 'postgres://localhost/test' });
  assert.equal(result.status, 0, result.output);
  assert.match(await f.calls(), /build-theme/);
});

test('dev builds a fresh checkout, creates private stable credentials, migrates, seeds and starts', async t => {
  const f = await fixture(t);
  const first = f.run();
  assert.equal(first.status, 0, first.output);
  const env = await readFile(f.envFile, 'utf8');
  assert.equal((await stat(f.envFile)).mode & 0o777, 0o600);
  const secrets = [...env.matchAll(/^(POSTGRES_PASSWORD|DEV_SEED_PASSWORD|REQUEST_TOKEN_SECRET)=([0-9a-f]{64})$/gm)];
  assert.equal(secrets.length, 3);
  assert.equal(new Set(secrets.map(([, , secret]) => secret)).size, 3);
  for (const [, , secret] of secrets) assert.equal(first.output.includes(secret), false);
  assert.ok(first.output.includes('http://127.0.0.1:' + f.port + '/admin'));
  assert.match(first.output, /admin@zveno\.local/);
  assert.match(first.output, /DEV_SEED_PASSWORD.*\.env|\.env.*DEV_SEED_PASSWORD/);

  const expectedSteps = 'build-theme\nbuild-admin\nbuild-islands\ncompose 5432 ' + secrets[0][2] + '\nmigrate\nseed\nserver\n';
  assert.equal(await f.calls(), expectedSteps);
  const second = f.run();
  assert.equal(second.status, 0, second.output);
  for (const [, , secret] of secrets) assert.equal(second.output.includes(secret), false);
  assert.equal(await readFile(f.envFile, 'utf8'), env);
  assert.equal(await f.calls(), expectedSteps.repeat(2));
});

test('dev keeps a legacy environment and passes the URL password and port to Compose', async t => {
  const f = await fixture(t);
  const text = '# keep this comment\nDATABASE_URL=postgres://zveno:local%40password%25@localhost:15432/zveno\n'
    + 'DEV_DATABASE_URL=postgres://tester@elsewhere.test/reset_target\nTHEMES_DIR=dev-themes\n';
  await writeFile(f.envFile, text);
  const result = f.run();
  assert.equal(result.status, 0, result.output);
  assert.equal(await readFile(f.envFile, 'utf8'), text);
  assert.match(await f.calls(), /^compose 15432 local@password%$/m);
  assert.equal(new URL((await f.target()).trim()).hostname, '127.0.0.1');
  assert.doesNotMatch(result.output, /local%40password|local@password/);
});

test('dev connects to the default loopback port if a local URL omits it', async t => {
  const f = await fixture(t);
  const result = f.run([], {
    DATABASE_URL: 'postgres://zveno:local-password@127.0.0.1/zveno',
    PGPORT: '25432',
  });
  assert.equal(result.status, 0, result.output);
  assert.match(await f.calls(), /^compose 5432 local-password$/m);
  assert.equal(new URL((await f.target()).trim()).port, '5432');
});

test('dev builds its bundled theme without replacing an installed theme', async t => {
  const f = await fixture(t);
  const installed = join(f.cwd, 'dev-themes', 'default', defaultManifest.version);
  await mkdir(installed, { recursive: true });
  const content = join(installed, 'installed-theme');
  await writeFile(content, 'site theme');
  const result = f.run(['--external-db'], {
    DEV_DATABASE_URL: 'postgres://tester:fixture@external.test/test_zveno',
    THEMES_DIR: 'dev-themes',
  });
  assert.equal(await readFile(content, 'utf8'), 'site theme');
  assert.equal(result.status, 0, result.output);
});

test('dev uses explicit demo credentials consistently without copying them into its new .env', async t => {
  const f = await fixture(t);
  const password = 'demo-private-override-for-test';
  const env = { DEV_SEED_PASSWORD: password };
  const first = f.run([], env);
  assert.equal(first.status, 0, first.output);
  const file = await readFile(f.envFile, 'utf8');
  const second = f.run([], env);
  assert.equal(second.status, 0, second.output);
  assert.equal(await readFile(f.envFile, 'utf8'), file);
  assert.equal(await readFile(join(f.cwd, 'seed-passwords'), 'utf8'), (password + '\n').repeat(2));
  assert.doesNotMatch(first.output + second.output + file, /demo-private-override/);
});

test('dev rejects contradictory local credentials and arbitrary DATABASE_URL before writing or building', async t => {
  const f = await fixture(t);
  for (const variables of [
    { DATABASE_URL: 'postgres://zveno:legacy-private@127.0.0.1:15432/zveno', POSTGRES_PASSWORD: 'different' },
    { DATABASE_URL: 'postgres://zveno:legacy-private@127.0.0.1:15432/zveno', POSTGRES_PORT: '5432' },
    { DATABASE_URL: 'postgres://owner:legacy-private@site.test/production' },
    { DATABASE_URL: 'postgres://zveno:legacy-private@127.0.0.1/zveno?search_path=other' },
  ]) {
    const result = f.run([], variables);
    assert.notEqual(result.status, 0);
    assert.match(result.output, /POSTGRES_PASSWORD|POSTGRES_PORT|DEV_DATABASE_URL/);
    assert.doesNotMatch(result.output, /legacy-private/);
  }
  await assert.rejects(f.calls(), { code: 'ENOENT' });
  await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
});

test('dev requires explicit external selection and explicit external seeding', async t => {
  const f = await fixture(t);
  const target = 'postgres://tester:fixture@external.test/test_zveno?search_path=zveno_dev_fixture';
  const env = { DEV_DATABASE_URL: target, DATABASE_URL: 'postgres://owner:fixture@site.test/live' };
  const withoutSelection = f.run([], env);
  assert.notEqual(withoutSelection.status, 0);
  assert.match(withoutSelection.output, /--external-db/);
  assert.notEqual(f.run(['--external-db'], { DATABASE_URL: env.DATABASE_URL }).status, 0);

  const result = f.run(['--external-db'], env);
  assert.equal(result.status, 0, result.output);
  assert.equal(await f.calls(), 'build-theme\nbuild-admin\nbuild-islands\nmigrate\nserver\n');
  assert.equal(await f.target(), target + '\n');

  const seeded = f.run(['--external-db', '--seed'], env);
  assert.equal(seeded.status, 0, seeded.output);
  assert.match(await f.calls(), /migrate\nseed\nserver\n$/);
  await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
});

test('dev stops before building or changing a stopped foreign or unconfigured existing database', async t => {
  const f = await fixture(t);
  for (const env of [
    { FOREIGN_CONTAINER: '/different/site/docker-compose.yml' },
    { ORPHAN_VOLUME: '1' },
  ]) {
    const result = f.run([], env);
    assert.notEqual(result.status, 0);
    assert.match(result.output, /Compose|PostgreSQL/);
    await assert.rejects(f.calls(), { code: 'ENOENT' });
    await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
  }
});

test('dev aborts queued steps after a build or migration fails', async t => {
  const f = await fixture(t);
  const target = { DEV_DATABASE_URL: 'postgres://tester:fixture@external.test/test_zveno' };
  const args = ['--external-db', '--seed'];
  const buildFailure = f.run(args, { ...target, FAIL_STEP: 'build-admin' });
  assert.notEqual(buildFailure.status, 0);
  assert.match(buildFailure.output, /build-admin/);
  assert.equal(await f.calls(), 'build-theme\nbuild-admin\n');

  const migrationFailure = f.run(args, { ...target, FAIL_STEP: 'migrate' });
  assert.notEqual(migrationFailure.status, 0);
  assert.match(migrationFailure.output, /migrate/);
  assert.equal(await f.calls(), 'build-theme\nbuild-admin\nbuild-theme\nbuild-admin\nbuild-islands\nmigrate\n');
});

test('dev stops cleanly on a terminal signal during startup or while serving', { skip: process.platform === 'win32' }, async t => {
  for (const [step, steps] of [
    ['build-admin', 'build-theme\nbuild-admin\n'],
    ['server', 'build-theme\nbuild-admin\nbuild-islands\nmigrate\nserver\n'],
  ]) {
    const f = await fixture(t);
    const run = f.start(['--external-db'], {
      DEV_DATABASE_URL: 'postgres://tester:fixture@external.test/test_zveno',
      WAIT_STEP: step,
    });
    const waiting = join(f.cwd, 'waiting');
    const deadline = Date.now() + 5000;
    while (true) {
      const ready = await readFile(waiting, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      if (ready === step) break;
      assert.ok(Date.now() < deadline, 'Timed out waiting for ' + step);
      await delay(20);
    }

    run.stop();
    const result = await run.finished;
    assert.equal(result.code, 0, result.output);
    assert.doesNotMatch(result.output, /failed|interrupted/i);
    assert.equal(await f.calls(), steps + 'stop ' + step + '\n');
  }
});

test('dev and the standalone demo seed refuse production before connecting to PostgreSQL', async t => {
  const f = await fixture(t);
  const result = f.run([], { NODE_ENV: 'production' });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /production/);
  await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
  await assert.rejects(f.calls(), { code: 'ENOENT' });

  const direct = spawnSync(process.execPath, ['--no-env-file', seedPath], {
    cwd: f.cwd,
    env: { NODE_ENV: 'production', DATABASE_URL: 'invalid-private-url' },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.notEqual(direct.status, 0);
  assert.match(direct.stderr, /seed.*production|production.*seed/i);
  assert.doesNotMatch(direct.stderr, /invalid-private-url|Invalid URL/);
});

test('a remote Docker context cannot redirect Compose away from the local dev database', async t => {
  const f = await fixture(t);
  for (const env of [{ DOCKER_HOST: 'tcp://remote.test:2376' },
    { DOCKER_CONTEXT: 'remote', DOCKER_ENDPOINT: 'ssh://remote.test' }]) {
    const result = f.run([], env);
    assert.notEqual(result.status, 0);
    assert.match(result.output, /local Docker/);
    await assert.rejects(f.calls(), { code: 'ENOENT' });
    await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
  }
});

test('dev stops before building into the installed theme directory', async t => {
  const f = await fixture(t);
  const result = f.run([], { THEMES_DIR: 'dist/themes' });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /overlaps installed themes/);
  await assert.rejects(f.calls(), { code: 'ENOENT' });
});

test('dev protects uploaded files and operator bundles from overlapping builds, including symlinks', async t => {
  for (const kind of ['disk', 'linked', 'builtin']) {
    const f = await fixture(t);
    const dir = join(f.cwd, kind === 'linked' ? 'uploads' : 'dist/admin/media');
    await mkdir(dir, { recursive: true });
    const marker = join(dir, 'keep');
    await writeFile(marker, 'original');
    if (kind === 'linked') {
      await mkdir(join(f.cwd, 'dist'));
      await symlink(dir, join(f.cwd, 'dist/admin'), 'dir');
    }
    const result = f.run([], kind === 'builtin'
      ? { BUILTIN_THEME_DIR: dir, THEME_PIN: 'builtin' } : { UPLOADS_DIR: dir });
    assert.notEqual(result.status, 0, kind);
    assert.match(result.output, /overlaps/);
    await assert.rejects(f.calls(), { code: 'ENOENT' });
    await assert.rejects(stat(f.envFile), { code: 'ENOENT' });
    assert.equal(await readFile(marker, 'utf8'), 'original');
  }
});

test('dev stops before the next database or server step when its link snapshot changed during startup', async t => {
  for (const [step, prohibited] of [['build-islands', 'migrate'], ['migrate', 'seed'], ['seed', 'server']]) {
    const f = await fixture(t);
    const result = f.run(['--external-db', '--seed'], {
      DEV_DATABASE_URL: 'postgres://localhost/test', DEV_SEED_PASSWORD: 'test-secret-startup', LINK_CHANGED: step,
    });
    assert.notEqual(result.status, 0, step);
    assert.match(result.output, /Module links changed/);
    assert.equal((await f.calls()).split('\n').includes(prohibited), false);
  }
});
