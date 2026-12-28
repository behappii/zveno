import { cp, mkdir } from 'node:fs/promises';
import { needsTheme } from '@zveno/module-kit';
import { siteConfig } from '../site.config.ts';
import { buildSiteTheme } from './lib/build-site-assets.ts';

// The runtime image copies this directory for both profiles.
await mkdir('builtin', { recursive: true });
if (needsTheme(siteConfig)) {
  const { output } = await buildSiteTheme({
    directory: 'packages/theme-default', modules: siteConfig.modules, outDir: 'dist',
  });
  await cp(output, 'builtin/default', { recursive: true });
}
