import { createApp } from '../packages/kernel/src/index.ts';
import { readRuntimeEnv } from '../packages/kernel/src/env.ts';
import { resolve } from 'node:path';
import { siteConfig } from '../site.config.ts';

const runtimeEnv = readRuntimeEnv();
const { app } = await createApp(siteConfig, {
  themes: {
    root: resolve(runtimeEnv.themesDir),
    builtinDir: runtimeEnv.builtinThemeDir ? resolve(runtimeEnv.builtinThemeDir) : undefined,
  },
  env: runtimeEnv,
  storageEnv: runtimeEnv.storage,
  mediaMaxBytes: runtimeEnv.mediaMaxBytes,
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  process.exit(0);
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: runtimeEnv.host, port: runtimeEnv.port });
app.log.info(`Admin: ${runtimeEnv.publicOrigin}/admin (open it at exactly this address)`);
