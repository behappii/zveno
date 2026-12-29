import { createDb } from '@zveno/db';
import { compareModules, createReleaseRegistry } from '@zveno/extension-runtime';
import { createApp } from '@zveno/kernel';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { startupThemes } from '@zveno/kernel/themes/bootstrap';
import { logFields } from '@zveno/module-kit/logging';
import { siteConfig } from '../site.config.ts';
import { needsTheme } from '@zveno/module-kit';

let failureEvent = 'server_configuration_failed';
const devLauncher = process.env.NODE_ENV === 'development' && process.connected;

async function start() {
  const runtimeEnv = readRuntimeEnv();
  failureEvent = 'server_registry_failed';
  const database = createDb(runtimeEnv.databaseUrl);
  const release = await createReleaseRegistry(database.db).readActiveRelease();
  const differences = compareModules(release, siteConfig.modules);
  failureEvent = 'server_theme_bootstrap_failed';
  const themes = needsTheme(siteConfig)
    ? await startupThemes(runtimeEnv, process.env.NODE_ENV === 'development' && process.argv[2] === '--dev-default')
    : undefined;
  failureEvent = 'server_initialization_failed';
  const { app } = await createApp(siteConfig, {
    database,
    themes,
    env: runtimeEnv,
    storageEnv: runtimeEnv.storage,
    mediaMaxBytes: runtimeEnv.mediaMaxBytes,
  });
  if (release.generation !== null) {
    if (differences.length) app.log.warn(logFields('release_configuration_mismatch'));
    else app.log.info(logFields('release_configuration_match'));
  }

  async function shutdown() {
    app.log.info(logFields('server_stopping'));
    try {
      await app.close();
    } catch {
      app.log.error(logFields('server_shutdown_failed'));
      process.exit(1);
    }
    process.exit(0);
  }

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());

  failureEvent = 'server_listen_failed';
  await app.listen({ host: runtimeEnv.host, port: runtimeEnv.port });
  app.log.info(logFields('server_started'));
  if (devLauncher) process.send?.('server_started');
}

await start().catch((error: NodeJS.ErrnoException) => {
  if (devLauncher && failureEvent === 'server_listen_failed' && error?.code === 'EADDRINUSE') {
    process.send?.('server_port_in_use');
  }
  console.error(JSON.stringify(logFields(failureEvent)));
  process.exit(1);
});
