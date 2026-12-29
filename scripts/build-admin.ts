import { resolve } from 'node:path';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { siteConfig } from '../site.config.ts';
import { sourceOutput, sourceSite } from './lib/site-source.ts';
import { buildSiteAdmin } from './lib/build-site-assets.ts';

const outDir = resolve(sourceOutput(), 'admin');
await assertBuildOutputs([outDir]);
await buildSiteAdmin({
  modules: (await sourceSite(siteConfig)).modules,
  outDir,
  watch: process.argv.includes('--watch'),
});
