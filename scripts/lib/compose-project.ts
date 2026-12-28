import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

type ComposeFile = 'docker-compose.yml' | 'compose.deploy.yml';

export function composeArgs(file: ComposeFile, project?: string) {
  const envFile = file === 'docker-compose.yml' ? '/dev/null' : resolve('.env.deploy');
  return ['compose', '--env-file', envFile, ...(project ? ['-p', project] : []), '-f', resolve(file)];
}

function readDocker(env: NodeJS.ProcessEnv, args: string[]) {
  const result = spawnSync('docker', args, { env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Could not inspect the Compose project. Check Docker and Compose settings.');
  return result.stdout.trim();
}

// The database URL is loopback on this machine. Pin the endpoint for all
// subsequent Compose calls, even if the user's current Docker context changes.
export function localDockerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const host = (!env.DOCKER_CONTEXT && env.DOCKER_HOST)
    || readDocker(env, ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']);
  if (!host.startsWith('unix:///') && !host.startsWith('npipe:////./pipe/')) {
    throw new Error('Development PostgreSQL requires a local Docker socket. Use --external-db for a separate database.');
  }
  return { ...env, DOCKER_CONTEXT: undefined, DOCKER_HOST: host };
}

export function assertComposeProject(env: NodeJS.ProcessEnv, file: ComposeFile, project?: string) {
  // Include stopped services. A project name can be shared by multiple working directories.
  const containers = readDocker(env, [...composeArgs(file, project), 'ps', '-a', '-q']);
  for (const id of containers.split(/\s+/).filter(Boolean)) {
    const files = readDocker(env, ['inspect', '--format', '{{ index .Config.Labels "com.docker.compose.project.config_files" }}', id]);
    if (files !== resolve(file)) {
      throw new Error('The Compose project already contains a container from another configuration. Choose a separate COMPOSE_PROJECT_NAME.');
    }
  }
}

export function assertNewComposeDatabase(env: NodeJS.ProcessEnv) {
  const rawConfig = readDocker(env, [...composeArgs('docker-compose.yml'), 'config', '--format', 'json']);
  let name: unknown;
  try {
    name = JSON.parse(rawConfig)?.volumes?.['zveno-postgres']?.name;
  } catch {
    throw new Error('Could not read the development Compose configuration.');
  }
  if (typeof name !== 'string' || !name) throw new Error('Could not find the development PostgreSQL volume in Compose.');
  const volumes = readDocker(env, ['volume', 'ls', '-q', '--filter', 'name=' + name]);
  if (volumes.split(/\s+/).includes(name)) {
    throw new Error('The PostgreSQL volume already exists. Restore its .env or choose a separate COMPOSE_PROJECT_NAME.');
  }
}
