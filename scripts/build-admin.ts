import { resolve } from 'node:path';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { siteConfig } from '../site.config.ts';
import { buildSiteAdmin } from './lib/build-site-assets.ts';

await assertBuildOutputs([resolve('dist/admin')]);
await buildSiteAdmin({
  modules: siteConfig.modules,
  outDir: 'dist/admin',
  watch: process.argv.includes('--watch'),
});
