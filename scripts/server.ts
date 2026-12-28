import { createApp } from '../packages/kernel/src/index.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { startupThemes } from '../packages/kernel/src/themes/bootstrap.ts';
import { logFields } from '../packages/module-kit/src/logging.ts';
import { siteConfig } from '../site.config.ts';

let failureEvent = 'server_configuration_failed';
async function start() {
  const runtimeEnv = readRuntimeEnv();
  failureEvent = 'server_theme_bootstrap_failed';
  const themes = await startupThemes(runtimeEnv, process.env.NODE_ENV === 'development' && process.argv[2] === '--dev-default');
  failureEvent = 'server_initialization_failed';
  const { app } = await createApp(siteConfig, {
    themes,
    env: runtimeEnv,
    storageEnv: runtimeEnv.storage,
    mediaMaxBytes: runtimeEnv.mediaMaxBytes,
  });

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
}

await start().catch(() => {
  console.error(JSON.stringify(logFields(failureEvent)));
  process.exit(1);
});
