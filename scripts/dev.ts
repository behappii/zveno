import { spawn, spawnSync } from 'node:child_process';
import { runMigrations } from '../packages/db/src/migrate.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { ModuleRegistry } from '../packages/module-kit/src/registry.ts';
import { siteConfig } from '../site.config.ts';

const runtimeEnv = readRuntimeEnv();
process.env.DATABASE_URL = runtimeEnv.databaseUrl;
const registry = new ModuleRegistry(siteConfig.modules);

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
}

run('docker', ['compose', 'up', '-d', '--wait', 'postgres']);

await runMigrations([
  ...siteConfig.coreMigrations,
  ...registry.modules.flatMap((module) => module.migrations ?? []),
]);

const seed = spawn(process.execPath, ['scripts/seed.ts'], {
  stdio: 'inherit',
  env: process.env,
});
await new Promise<void>((resolve, reject) => {
  seed.once('error', reject);
  seed.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Seed failed: ${code}`)));
});

const server = spawn(process.execPath, ['scripts/server.ts'], {
  stdio: 'inherit',
  env: process.env,
});
const stop = () => server.kill('SIGTERM');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
await new Promise<void>((resolve, reject) => {
  server.once('error', reject);
  server.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Server stopped: ${code}`)));
});
