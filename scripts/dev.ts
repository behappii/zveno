import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { MIN_PASSWORD_LENGTH } from '@zveno/kernel/auth/passwords';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { needsTheme } from '@zveno/module-kit';
import { assertComposeProject, assertNewComposeDatabase, composeArgs, localDockerEnv } from './lib/compose-project.ts';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { readDevConfig, saveDevEnv } from './lib/dev-env.ts';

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

async function run(command: string, args: string[], env: NodeJS.ProcessEnv, step: string, onMessage?: (message: unknown) => void) {
  // Forward a terminal signal to the active step once, including its subprocesses.
  const detached = process.platform !== 'win32';
  const child = spawn(command, args, {
    stdio: onMessage ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit', env, detached,
  });
  if (onMessage) child.once('message', onMessage);
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (detached && child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
        return;
      } catch {
        // The group may already have exited.
      }
    }
    child.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', () => reject(new Error('Could not start ' + step + '.')));
      child.once('exit', (code, signal) => {
        if (stopping || signal === 'SIGINT' || signal === 'SIGTERM') reject(interrupted);
        else if (code === 0) resolve();
        else reject(new Error(step + ' failed (' + (code ?? signal) + ').'));
      });
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

async function startDev() {
  const { env, seed, postgres, newEnvFile } = await readDevConfig(process.argv.slice(2), process.env);
  const runtime = readRuntimeEnv(env);
  if (seed && env.DEV_SEED_PASSWORD && env.DEV_SEED_PASSWORD.length < MIN_PASSWORD_LENGTH) {
    throw new Error('DEV_SEED_PASSWORD must be at least ' + MIN_PASSWORD_LENGTH + ' characters.');
  }

  // Site configuration can choose modules based on the development environment.
  Object.assign(process.env, env);
  const { siteConfig } = await import('../site.config.ts');
  const outputs = [resolve('dist/admin'), resolve('dist/islands'), resolve('dist/islands/manifest.json')];
  const themeRoots = [resolve('themes'), resolve(runtime.themesDir)];
  let output: string | undefined;
  if (needsTheme(siteConfig)) {
    const manifest = new URL(import.meta.resolve('@zveno/theme-default/theme.json'));
    const { name, version } = JSON.parse(await readFile(manifest, 'utf8'));
    output = resolve('dist/themes', name, version);
    outputs.push(output, resolve(output, 'server'), resolve(output, 'theme.json'), resolve('dist', `${name}-${version}.zip`));
    themeRoots.push(...themeRoots.map(root => resolve(root, name, version)));
  }
  await assertBuildOutputs(outputs, themeRoots);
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

  const script = (name: string, ...args: string[]) =>
    run(process.execPath, ['--no-env-file', 'scripts/' + name + '.ts', ...args], env, name);
  if (output) await script('build-theme', 'packages/theme-default');
  await script('build-admin');
  await script('build-islands');

  if (composeEnv) {
    assertComposeProject(composeEnv, composeFile);
    await run('docker', [...composeArgs(composeFile), 'up', '-d', '--wait', 'postgres'], composeEnv, 'Compose PostgreSQL');
  }
  await script('migrate');
  if (seed) await script('seed');

  const useDevDefault = output && !env.BUILTIN_THEME_DIR;
  if (output) env.BUILTIN_THEME_DIR ||= output;
  const serverArgs = ['--no-env-file', '--no-install', 'scripts/server.ts'];
  if (useDevDefault) serverArgs.push('--dev-default');
  await run(process.execPath, serverArgs, env, 'server', message => {
    if (message === 'server_port_in_use') console.error(portInUse(runtime.port));
    if (message !== 'server_started') return;
    console.log('Admin: ' + runtime.publicOrigin + '/admin');
    if (seed && env.DEV_SEED_PASSWORD) {
      console.log('Demo login: admin@zveno.local. Password: DEV_SEED_PASSWORD from the environment, or .env by default.');
    }
  });
}

await startDev().catch((error: unknown) => {
  if (error === interrupted) return;
  console.error(error instanceof Error ? error.message : 'Development startup failed.');
  process.exitCode = 1;
});
