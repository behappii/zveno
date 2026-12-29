import { createDb } from '@zveno/db';
import { compareModules, createReleaseRegistry, loadRelease, previousReleaseAssets, ReleaseSdkError } from '@zveno/extension-runtime';
import { createApp, kernelPermissions } from '@zveno/kernel';
import { readRuntimeEnv } from '@zveno/kernel/env';
import { startupThemes } from '@zveno/kernel/themes/bootstrap';
import { loadReleaseTheme, ReleaseRendererMismatch } from '@zveno/kernel/themes/release';
import { logFields } from '@zveno/module-kit/logging';
import { siteConfig } from '../site.config.ts';
import { needsTheme } from '@zveno/module-kit';

let failureEvent = 'server_configuration_failed';
let themeContext: { theme: string; version: string } | undefined;
const devLauncher = process.env.NODE_ENV === 'development' && process.connected;

async function start() {
  const runtimeEnv = readRuntimeEnv();
  const mode = process.env.ZVENO_RELEASE_MODE || 'source';
  if (mode !== 'source' && mode !== 'registry') throw new Error('Invalid ZVENO_RELEASE_MODE');
  if (mode === 'registry' && (runtimeEnv.themePin || runtimeEnv.themeCodeInstall)) {
    throw new Error('The active release controls theme selection');
  }
  failureEvent = 'server_registry_failed';
  const database = createDb(runtimeEnv.databaseUrl);
  const registry = createReleaseRegistry(database.db);
  const release = await registry.readActiveRelease();
  const loaded = mode === 'registry'
    ? await loadRelease(siteConfig, release, process.env.EXTENSIONS_DIR, kernelPermissions.map(p => p.name))
    : undefined;
  const config = loaded?.site ?? siteConfig;
  if (loaded) {
    const previous = await registry.readPreviousRelease(loaded.runtime.generation);
    loaded.runtime.previous = await previousReleaseAssets(release, previous, process.env.EXTENSIONS_DIR);
  }
  const differences = compareModules(release, config.modules);
  const theme = release.packages.find(pkg => pkg.enabled && pkg.manifest.kind === 'theme')?.manifest;
  if (loaded && theme) themeContext = { theme: theme.name, version: theme.version };
  failureEvent = 'server_theme_bootstrap_failed';
  const themes = loaded
    ? loaded.themeDir ? {
      root: runtimeEnv.themesDir,
      fixed: await loadReleaseTheme(loaded.themeDir, config.modules, loaded.ssr, loaded.assetBases, config),
    } : undefined
    : needsTheme(config)
      ? await startupThemes(runtimeEnv, process.env.NODE_ENV === 'development' && process.argv[2] === '--dev-default')
      : undefined;
  failureEvent = 'server_initialization_failed';
  const { app } = await createApp(config, {
    runtime: loaded?.runtime,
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
  if (error instanceof ReleaseSdkError) failureEvent = 'server_release_sdk_mismatch';
  if (error instanceof ReleaseRendererMismatch) failureEvent = 'server_release_ssr_incompatible';
  console.error(JSON.stringify(logFields(failureEvent, error instanceof ReleaseRendererMismatch ? themeContext : undefined)));
  process.exit(1);
});
