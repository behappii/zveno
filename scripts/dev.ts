import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { MIN_PASSWORD_LENGTH } from '../packages/kernel/src/auth/passwords.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import defaultTheme from '../packages/theme-default/theme.json' with { type: 'json' };
import { assertComposeProject, assertNewComposeDatabase, composeArgs, localDockerEnv } from './lib/compose-project.ts';
import { assertSeparateBuildPaths } from './check-theme.ts';
import { readDevConfig, saveDevEnv } from './lib/dev-env.ts';

const composeFile = 'docker-compose.yml';
const interrupted = Symbol('Development startup interrupted');

async function run(command: string, args: string[], env: NodeJS.ProcessEnv, step: string) {
  // Forward a terminal signal to the active step once, including its subprocesses.
  const detached = process.platform !== 'win32';
  const child = spawn(command, args, { stdio: 'inherit', env, detached });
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

  const output = resolve('dist/themes', defaultTheme.name, defaultTheme.version);
  const outputs = [
    output, resolve(output, 'server'), resolve(output, 'theme.json'), resolve('dist', `default-${defaultTheme.version}.zip`),
    resolve('dist/admin'), resolve('dist/islands'), resolve('dist/islands/manifest.json'),
  ];
  const themeRoots = [resolve('themes'), resolve(runtime.themesDir)];
  await assertSeparateBuildPaths(outputs, themeRoots.flatMap(root => [root, resolve(root, defaultTheme.name, defaultTheme.version)]));
  if (runtime.builtinThemeDir) await assertSeparateBuildPaths(outputs, [resolve(runtime.builtinThemeDir)], 'the configured built-in theme');
  if (runtime.storage.kind === 'disk') await assertSeparateBuildPaths(outputs, [resolve(runtime.storage.uploadsDir)], 'media storage');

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
  await script('build-theme', 'packages/theme-default');
  await script('build-admin');
  await script('build-islands');

  if (composeEnv) {
    assertComposeProject(composeEnv, composeFile);
    await run('docker', [...composeArgs(composeFile), 'up', '-d', '--wait', 'postgres'], composeEnv, 'Compose PostgreSQL');
  }
  await script('migrate');
  if (seed) await script('seed');

  const useDevDefault = !env.BUILTIN_THEME_DIR;
  env.BUILTIN_THEME_DIR ||= output;
  console.log('Admin: ' + runtime.publicOrigin + '/admin');
  if (seed && env.DEV_SEED_PASSWORD) {
    console.log('Demo login: admin@zveno.local. Password: DEV_SEED_PASSWORD from the environment, or .env by default.');
  }
  await script('server', ...(useDevDefault ? ['--dev-default'] : []));
}

await startDev().catch((error: unknown) => {
  if (error === interrupted) return;
  console.error(error instanceof Error ? error.message : 'Development startup failed.');
  process.exitCode = 1;
});
