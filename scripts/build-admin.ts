import { siteConfig } from '../site.config.ts';
import { buildSiteAdmin } from './lib/build-site-assets.ts';

await buildSiteAdmin({
  modules: siteConfig.modules,
  outDir: 'dist/admin',
  watch: process.argv.includes('--watch'),
});
