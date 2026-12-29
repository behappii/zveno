import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { MIN_PASSWORD_LENGTH } from '@zveno/kernel/auth/passwords';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { needsTheme } from '@zveno/module-kit';
import { assertComposeProject, assertNewComposeDatabase, composeArgs, localDockerEnv } from './lib/compose-project.ts';
import { assertBuildOutputs, assertLinkedSources } from './lib/build-paths.ts';
import { readDevConfig, saveDevEnv } from './lib/dev-env.ts';
import { readLinkState } from './lib/module-link.ts';
import { queueChanges, watchDevSources, type DevChange } from './lib/dev-reload.ts';
import { devProcess } from './lib/dev-process.ts';
import { copyDevAsset, themeAssets } from './lib/dev-assets.ts';
import type { DevCheck } from './lib/dev-check.ts';

const composeFile = 'docker-compose.yml';
const interrupted = Symbol('Development startup interrupted');

function portInUse(port: number) {
  return `HTTP port ${port} is already in use. If Zveno is running, press Ctrl+C in its terminal before restarting.`;
}

async function checkDevPort(host: string, port: number) {
  // The actual server still has to bind after the build and migrations.
  await new Promise<void>((resolve, reject) => {
    const probe = createServer(socket => socket.destroy());
    probe.once('error', (error: NodeJS.ErrnoException) => {
      reject(new Error(error.code === 'EADDRINUSE'
        ? portInUse(port)
        : `Cannot listen on HTTP port ${port}. Check HOST and PORT.`));
    });
    probe.listen({ host, port, exclusive: true }, () => {
      probe.close(error => error ? reject(error) : resolve());
    });
  });
}

const controller = new AbortController();
const { signal } = controller;

async function startDev(temp: string) {
  const { env, seed, postgres, newEnvFile } = await readDevConfig(process.argv.slice(2), process.env);
  const runtime = readRuntimeEnv(env);
  if (seed && env.DEV_SEED_PASSWORD && env.DEV_SEED_PASSWORD.length < MIN_PASSWORD_LENGTH) {
    throw new Error('DEV_SEED_PASSWORD must be at least ' + MIN_PASSWORD_LENGTH + ' characters.');
  }

  // NODE_PATH must be set at process creation for Bun to resolve the site's
  // SDK when importing a module from a neighboring directory.
  env.NODE_PATH = resolve('node_modules');
  const source = (env.ZVENO_RELEASE_MODE || 'source') === 'source';
  env.ZVENO_DEV_MODULES = source ? '1' : '0';
  delete env.ZVENO_DEV_THEME;
  delete env.ZVENO_DEV_OUTPUT;
  delete env.ZVENO_DEV_LINKS;
  Object.assign(process.env, env);
  type Links = Awaited<ReturnType<typeof readLinkState>>;
  const readLinks = async () => source ? readLinkState(temp) : [];
  function environment(links: Links, dir?: string) {
    return {
      ...env, ZVENO_DEV_LINKS: JSON.stringify(links),
      ZVENO_DEV_OUTPUT: dir ?? (links.length ? resolve(temp, 'live') : undefined),
    };
  }
  async function script(name: string, vars: NodeJS.ProcessEnv, args: string[] = [], receive?: (value: DevCheck) => void) {
    const command = ['--no-env-file', '--no-install', 'scripts/' + name + '.ts', ...args];
    const task = devProcess(process.execPath, command, { env: vars, step: name, signal, ipc: !!receive });
    if (receive) task.child.on('message', receive);
    await task.finished;
    signal.throwIfAborted();
  }
  async function inspect(links: Links, pending: boolean): Promise<DevCheck> {
    if (!pending && !links.length) {
      const { siteConfig } = await import('../site.config.ts');
      return {
        root: process.cwd(), linkedRoots: [], theme: needsTheme(siteConfig), pending: [],
        renderSources: siteConfig.modules.flatMap(module => [...Object.values(module.templates ?? {}),
          ...Object.values(module.optionalTemplates ?? {}), ...Object.values(module.blocks ?? {})]),
      };
    }
    let details: DevCheck | undefined;
    await script('lib/dev-check', environment(links), pending ? ['--pending'] : [], value => { details = value; });
    if (!details) throw new Error('Missing development configuration.');
    return details;
  }
  async function outputs(links: Links, sources: DevCheck, target?: string) {
    const vars = environment(links, target);
    const dir = vars.ZVENO_DEV_OUTPUT || resolve('dist');
    const paths = [resolve(dir, 'admin'), resolve(dir, 'admin/assets'), resolve(dir, 'islands'), resolve(dir, 'islands/manifest.json')];
    const themeRoots = [resolve('themes'), resolve(runtime.themesDir)];
    let theme: string | undefined;
    let builtin: string | undefined;
    if (sources.theme) {
      const manifest = new URL(import.meta.resolve('@zveno/theme-default/theme.json'));
      const { name, version } = JSON.parse(await readFile(manifest, 'utf8'));
      const bundle = (base: string) => {
        const path = resolve(base, 'themes', name, version);
        paths.push(path, ...['assets', 'server', 'theme.json'].map(part => resolve(path, part)),
          resolve(base, name + '-' + version + '.zip'));
        return path;
      };
      theme = bundle(dir);
      builtin = links.length ? bundle(resolve(temp, 'builtin')) : theme;
      themeRoots.push(...themeRoots.map(root => resolve(root, name, version)));
    }
    await assertLinkedSources(paths, sources.linkedRoots);
    await assertBuildOutputs(paths, themeRoots);
    const assets = theme ? await themeAssets() : [];
    return { vars, theme, builtin, links, sources: { ...sources, assetSources: assets.map(a => a.source) }, assets };
  }
  type Build = Awaited<ReturnType<typeof outputs>>;
  async function build({ vars, theme, builtin }: Build) {
    if (theme) {
      if (builtin !== theme && !env.BUILTIN_THEME_DIR) {
        await script('build-theme', environment([], resolve(temp, 'builtin')), ['packages/theme-default']);
      }
      await script('build-theme', vars, ['packages/theme-default']);
    }
    await script('build-admin', vars);
    await script('build-islands', vars);
  }
  const initial = await readLinks();
  let active = await outputs(initial, await inspect(initial, false));
  await checkDevPort(runtime.host, runtime.port);

  const composeEnv = postgres && localDockerEnv({
    ...process.env,
    DATABASE_URL: undefined,
    DEV_DATABASE_URL: undefined,
    DEV_SEED_PASSWORD: undefined,
    REQUEST_TOKEN_SECRET: undefined,
    COMPOSE_REMOVE_ORPHANS: '0',
    POSTGRES_PASSWORD: postgres.password,
    POSTGRES_PORT: postgres.port,
  });
  if (composeEnv) {
    assertComposeProject(composeEnv, composeFile);
    if (newEnvFile) {
      assertNewComposeDatabase(composeEnv);
      await saveDevEnv(newEnvFile);
    }
  }

  async function unchanged(links: Links) {
    if (JSON.stringify(await readLinks()) !== JSON.stringify(links)) {
      throw new Error('Module links changed. Restart bun run dev.');
    }
  }
  await build(active);
  await unchanged(initial);
  if (composeEnv) {
    assertComposeProject(composeEnv, composeFile);
    await devProcess('docker', [...composeArgs(composeFile), 'up', '-d', '--wait', 'postgres'],
      { env: composeEnv, step: 'Compose PostgreSQL', signal }).finished;
    signal.throwIfAborted();
  }
  await unchanged(initial);
  await script('migrate', active.vars);
  if (seed) {
    await unchanged(initial);
    await script('seed', active.vars);
  }

  let running: ReturnType<typeof devProcess> | undefined;
  let watcher: ReturnType<typeof watchDevSources> | undefined;
  let hmr = false;
  let watched: readonly string[] = [];
  const unlinked = new Set<string>();
  let finish!: () => void;
  let fail!: (error: unknown) => void;
  const done = new Promise<void>((ok, reject) => { finish = ok; fail = reject; });
  function warn() {
    if (!signal.aborted) console.error('Could not apply development changes. Fix the source and save again.');
  }
  const queue = queueChanges(refresh, warn);
  function watch(sources: DevCheck) {
    if (!source) return;
    for (const root of watched) if (!sources.linkedRoots.includes(root)) unlinked.add(root);
    for (const root of sources.linkedRoots) unlinked.delete(root);
    const updated = watchDevSources({ ...sources, unlinked: [...unlinked] }, queue.push, warn, true);
    watched = sources.linkedRoots;
    watcher?.close();
    watcher = updated;
  }
  function launch() {
    const args = ['--no-env-file', '--no-install', 'scripts/server.ts'];
    const vars: NodeJS.ProcessEnv = { ...active.vars };
    if (active.builtin && !env.BUILTIN_THEME_DIR) {
      vars.BUILTIN_THEME_DIR = active.builtin;
      vars.ZVENO_DEV_THEME = active.theme;
      args.push('--dev-default');
    }
    hmr = false;
    const task = devProcess(process.execPath, args, { env: vars, step: 'server', signal, ipc: true });
    running = task;
    task.child.on('message', message => {
      if (running !== task) return;
      if (message === 'server_port_in_use') console.error(portInUse(runtime.port));
      if (message === 'dev_hmr') hmr = true;
      if (message !== 'server_started') return;
      console.log('Admin: ' + runtime.publicOrigin + '/admin');
      if (seed && env.DEV_SEED_PASSWORD) {
        console.log('Demo login: admin@zveno.local. Password: DEV_SEED_PASSWORD from the environment, or .env by default.');
      }
    });
    task.finished.then(() => { if (running === task) finish(); }, fail);
  }
  async function stop() {
    const task = running;
    running = undefined;
    if (!task) return;
    task.stop();
    await task.finished;
  }
  const pending = ({ pending }: DevCheck) => {
    if (!pending.length) return false;
    console.warn('Pending migrations: ' + pending.join(', ') + '. Review them and restart bun run dev.');
    return true;
  };
  async function refresh(batch: DevChange[], stale: () => boolean) {
    if (signal.aborted) return;
    if (batch.some(change => change.kind === 'migration')) {
      console.warn('SQL files changed. Review migrations and restart bun run dev to apply pending steps.');
    }
    const serverChanged = !running || batch.some(change => change.kind === 'server' || (!hmr && change.kind === 'client'));
    let themeChanged = batch.some(change => change.kind === 'theme');
    if (!serverChanged && !themeChanged && active.theme) {
      const files = batch.filter(change => change.kind === 'asset');
      for (const { path } of files) {
        if (!await copyDevAsset(active.assets, path, active.theme)) themeChanged = true;
      }
      if (!themeChanged && files.length && running?.child.connected) running.child.send('dev_css');
    }
    if (!serverChanged && !themeChanged) return;
    // Unlink revokes access even when another module is broken or needs SQL.
    // Watch the new roots before loading their code so a repair can be detected.
    let links: Links;
    try { links = await readLinks(); }
    catch (error) {
      await stop();
      watch({ ...active.sources, linkedRoots: [] });
      throw error;
    }
    if (active.links.some(a => !links.some(b => a.name === b.name && a.directory === b.directory))) await stop();
    const linkedRoots = links.map(link => link.directory);
    if (JSON.stringify(linkedRoots) !== JSON.stringify(watched)) watch({ ...active.sources, linkedRoots });
    const sources = await inspect(links, true);
    if (pending(sources) || stale()) return;
    // Keep serving the last verified files if a rebuild is interrupted or
    // rejected. Two alternating trees bound disk usage across a long session.
    const target = active.vars.ZVENO_DEV_OUTPUT === resolve(temp, 'live') ? 'next' : 'live';
    const next = await outputs(links, sources, resolve(temp, target));
    await build(next);
    if (stale() || pending(await inspect(links, true))) return;
    await unchanged(links);
    if (stale()) return;
    await stop();
    if (stale() || signal.aborted) return;
    watch(next.sources);
    active = next;
    launch();
  }
  const quit = () => finish();
  signal.addEventListener('abort', quit, { once: true });
  try {
    watch(active.sources);
    await unchanged(initial);
    launch();
    await done;
  } finally {
    signal.removeEventListener('abort', quit);
    watcher?.close();
    await queue.close();
    await stop();
  }
}

const abort = () => controller.abort(interrupted);
process.once('SIGINT', abort);
process.once('SIGTERM', abort);
const temp = await mkdtemp(resolve(await realpath(tmpdir()), 'zveno-dev-build-'));
try {
  await startDev(temp);
} catch (error) {
  if (error !== interrupted) {
    console.error(error instanceof Error ? error.message : 'Development startup failed.');
    process.exitCode = 1;
  }
} finally {
  process.off('SIGINT', abort);
  process.off('SIGTERM', abort);
  await rm(temp, { recursive: true, force: true });
}
