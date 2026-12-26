import { join, resolve } from 'node:path';
import { buildSiteAdmin, buildSiteTheme } from '../../scripts/lib/build-site-assets.ts';
import { siteConfig } from './site.config.ts';

const root = resolve(import.meta.dirname, '../..');
const outDir = join(root, 'dist/examples/real-estate');
const { modules } = siteConfig;

for (const name of ['default', 'plain']) {
  await buildSiteTheme({ directory: join(root, 'packages', `theme-${name}`), modules, outDir });
}
await buildSiteAdmin({ modules, outDir: join(outDir, 'admin') });
