import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'vite';
import { sourceNotice } from '../packages/theme-kit/src/source-notice.ts';

const watch = process.argv.includes('--watch');
const outDir = resolve('dist/admin');

await build({
  configFile: resolve('packages/admin/vite.config.ts'),
  build: watch ? { watch: {} } : {},
});

if (!watch) {
  const html = await readFile(resolve(outDir, 'index.html'), 'utf8');
  if (/<script(?![^>]*\bsrc=)/.test(html) || /\sstyle=/.test(html)) {
    throw new Error('Admin index.html must not contain inline scripts or styles (CSP)');
  }
  const assets = await readdir(resolve(outDir, 'assets'));
  for (const name of assets.filter((asset) => asset.endsWith('.js'))) {
    const js = await readFile(resolve(outDir, 'assets', name), 'utf8');
    if (!js.includes(sourceNotice)) throw new Error(name + ' is missing the Zveno source notice');
  }
  for (const name of assets.filter((asset) => asset.endsWith('.css'))) {
    const css = await readFile(resolve(outDir, 'assets', name), 'utf8');
    if (css.includes('fonts.googleapis.com')) throw new Error(`${name} still loads fonts from Google`);
    if (css.includes('data:')) throw new Error(`${name} contains data: URLs blocked by CSP`);
  }
  if (!assets.some((asset) => asset.endsWith('.woff2'))) {
    throw new Error('Admin build has no local Onest font files');
  }
  console.log(`Built admin: ${outDir} (${assets.length} assets)`);
}
