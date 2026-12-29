import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { coreMigrations } from '@zveno/db/core-migrations';
import { runMigrations } from '@zveno/db/migrate';
import type { ReleasePackage } from '@zveno/extension-kit';
import { createReleaseRegistry, loadRelease } from '@zveno/extension-runtime';
import { kernelPermissions } from '@zveno/kernel';
import { createSite } from '../../scripts/create-site.ts';
import { siteMigrationPlan } from '../../scripts/migrate.ts';
import { testSchema, type Cleanup } from './database.ts';
import { publisherWorkspace } from './extension-build.ts';

async function availablePort() {
  const probe = createServer();
  return new Promise<number>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      assert.ok(address && typeof address !== 'string');
      probe.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

export async function releaseHostFixture(t: Cleanup) {
  const temp = await mkdtemp(join(tmpdir(), 'zveno-release-host-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const db = await testSchema(t);
  const publisher = await publisherWorkspace();
  t.after(publisher.clean);
  const cwd = join(temp, 'empty');
  // Do not let the consumer resolve the publisher's SDK through a parent node_modules.
  const volume = join(temp, 'volume', 'extensions');
  await mkdir(volume, { recursive: true });
  const port = await availablePort();
  const origin = 'http://127.0.0.1:' + port;
  const password = randomUUID();
  await createSite(cwd, 'empty');
  const buildEnv = { PATH: process.env.PATH, HOME: process.env.HOME, BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR };
  const env = {
    ...buildEnv, NODE_ENV: 'development', DATABASE_URL: db.url, NODE_PATH: join(cwd, 'node_modules'),
    PORT: String(port), HOST: '127.0.0.1', PUBLIC_ORIGIN: origin, HTML_CACHE: '1', EXTENSIONS_DIR: volume,
  };
  function run(args: string[], variables = buildEnv as NodeJS.ProcessEnv) {
    const child = spawnSync(process.execPath, ['--no-env-file', ...args], { cwd, env: variables, encoding: 'utf8', timeout: 60_000 });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, args.join(' ') + ': ' + child.stderr.slice(-600).replaceAll(db.url, '[database]'));
  }
  run(['install', '--offline', '--frozen-lockfile']);
  run(['run', 'admin:build']);
  run(['run', 'db:migrate'], env);
  run(['run', 'db:seed'], { ...env, DEV_SEED_PASSWORD: password });
  const registry = createReleaseRegistry(db.connect(), volume);
  async function accept(packages: ReleasePackage[]) {
    if (packages.length) await cp(publisher.root, volume, { recursive: true, force: false });
    const active = await registry.readActiveRelease();
    const id = await registry.acceptRelease(packages, { actorId: 'test', expectedGeneration: active.generation });
    const { site } = await loadRelease(
      { name: 'Zveno', locales: ['ru', 'en'], defaultLocale: 'ru', coreMigrations, modules: [] },
      { generation: id, packages }, publisher.root, kernelPermissions.map(p => p.name),
    );
    const { migrations, backfills } = siteMigrationPlan(site);
    await runMigrations(migrations, db.url, { backfills });
    return { id, site };
  }
  const shell = async () => {
    const dir = join(cwd, 'dist/admin');
    const hash = createHash('sha256');
    for (const file of (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter(f => f.isFile()).map(f => join(f.parentPath, f.name)).sort()) hash.update(file).update(await readFile(file));
    return hash.digest('hex');
  };
  const get = (path: string, init?: RequestInit) =>
    fetch(origin + path, { signal: AbortSignal.timeout(5_000), ...init });
  let stop = async () => {};
  t.after(() => stop());
  async function start(mode = 'registry') {
    await stop();
    const before = performance.now();
    const server = spawn(process.execPath, ['--no-env-file', '--no-install', 'scripts/server.ts'], {
      cwd, env: { ...env, ZVENO_RELEASE_MODE: mode }, stdio: ['ignore', 'ignore', 'pipe'],
    });
    let event = '';
    server.stderr.on('data', chunk => { event += String(chunk).match(/server_[a-z_]+/g)?.join(' ') ?? ''; });
    const exited = new Promise<void>(resolve => server.once('close', () => resolve()));
    stop = async () => {
      if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
      const deadline = setTimeout(() => server.kill('SIGKILL'), 8_000);
      try { await exited; } finally { clearTimeout(deadline); }
    };
    while (performance.now() - before < 20_000) {
      if (server.exitCode !== null || server.signalCode !== null) throw new Error('Server exited: ' + event);
      const response = await get('/api/ready').catch(() => undefined);
      if (response?.ok) return performance.now() - before;
      await delay(50);
    }
    throw new Error('Server did not become ready: ' + event);
  }
  return { db, origin, password, publisher, volume, accept, shell, start, stop: () => stop(), get };
}
