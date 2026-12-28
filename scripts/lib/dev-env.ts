import { randomBytes } from 'node:crypto';
import { link, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

type LocalPostgres = { password: string; port: string };
type DevConfig = {
  env: NodeJS.ProcessEnv;
  seed: boolean;
  postgres?: LocalPostgres;
  newEnvFile?: string;
};

function postgresUrl(value: string | undefined, variable: string): URL {
  const url = value && URL.canParse(value) ? new URL(value) : undefined;
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname
    || url.pathname.length < 2 || url.hash) {
    throw new Error(variable + ' must contain a PostgreSQL host and database.');
  }
  return url;
}

function postgresPort(port: string): string {
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('The PostgreSQL port must be between 1 and 65535.');
  }
  return String(Number(port));
}

function localPostgres(env: NodeJS.ProcessEnv): LocalPostgres {
  if (!env.DATABASE_URL) {
    return { password: env.POSTGRES_PASSWORD || '', port: postgresPort(env.POSTGRES_PORT || '5432') };
  }
  const url = postgresUrl(env.DATABASE_URL, 'DATABASE_URL');
  if (!['127.0.0.1', 'localhost'].includes(url.hostname.toLowerCase())
    || url.username !== 'zveno' || url.pathname !== '/zveno' || url.search) {
    throw new Error('DATABASE_URL must point to local Compose PostgreSQL. Set DEV_DATABASE_URL and pass --external-db for a test database.');
  }

  let password: string;
  try {
    password = decodeURIComponent(url.password);
  } catch {
    throw new Error('DATABASE_URL contains an invalid PostgreSQL password encoding.');
  }
  const port = postgresPort(url.port || '5432');
  if (env.POSTGRES_PASSWORD && env.POSTGRES_PASSWORD !== password) {
    throw new Error('POSTGRES_PASSWORD disagrees with DATABASE_URL.');
  }
  if (env.POSTGRES_PORT && postgresPort(env.POSTGRES_PORT) !== port) {
    throw new Error('POSTGRES_PORT disagrees with DATABASE_URL.');
  }
  return { password, port };
}

export async function readDevConfig(args: readonly string[], input: NodeJS.ProcessEnv): Promise<DevConfig> {
  if (input.NODE_ENV === 'production') throw new Error('dev is unavailable with NODE_ENV=production.');

  const external = args.includes('--external-db');
  if (new Set(args).size !== args.length || args.some(arg => arg !== '--external-db' && arg !== '--seed')
    || (args.includes('--seed') && !external)) {
    throw new Error('Usage: bun run dev [--external-db [--seed]]');
  }

  const env: NodeJS.ProcessEnv = { ...input, NODE_ENV: 'development', ZVENO_DEPLOY_GRANTS: '0' };
  if (external) {
    const url = postgresUrl(input.DEV_DATABASE_URL, 'DEV_DATABASE_URL');
    return { env: { ...env, DATABASE_URL: url.href }, seed: args.includes('--seed') };
  }

  const postgres = localPostgres(input);
  let newEnvFile: string | undefined;
  if (!postgres.password) {
    const existing = await lstat('.env').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (existing || input.DATABASE_URL) {
      throw new Error('Set the existing PostgreSQL password in DATABASE_URL or POSTGRES_PASSWORD.');
    }

    postgres.password = randomBytes(32).toString('hex');
    const seedPassword = randomBytes(32).toString('hex');
    const tokenSecret = randomBytes(32).toString('hex');
    env.DEV_SEED_PASSWORD ??= seedPassword;
    env.REQUEST_TOKEN_SECRET ??= tokenSecret;
    newEnvFile = [
      'POSTGRES_PASSWORD=' + postgres.password,
      'POSTGRES_PORT=' + postgres.port,
      'DATABASE_URL=postgres://zveno:' + postgres.password + '@127.0.0.1:' + postgres.port + '/zveno',
      'DEV_SEED_PASSWORD=' + seedPassword,
      'REQUEST_TOKEN_SECRET=' + tokenSecret,
      '',
    ].join('\n');
  }
  if (postgres.password.includes('\0')) throw new Error('PostgreSQL password must not contain NUL.');

  return {
    env: { ...env, DATABASE_URL: 'postgres://zveno:' + encodeURIComponent(postgres.password) + '@127.0.0.1:' + postgres.port + '/zveno' },
    seed: true,
    postgres,
    newEnvFile,
  };
}

export async function saveDevEnv(contents: string) {
  const staging = await mkdtemp('.zveno-dev-');
  try {
    const file = join(staging, '.env');
    await writeFile(file, contents, { flag: 'wx', mode: 0o600 });
    // Publish the completed file without replacing an environment created in parallel.
    await link(file, '.env').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new Error('.env appeared during setup. Run bun run dev again.');
      throw error;
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
