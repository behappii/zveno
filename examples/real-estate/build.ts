import { join, resolve } from 'node:path';
import { buildSiteAdmin, buildSiteTheme } from '../../scripts/lib/build-site-assets.ts';
import { realEstate } from './index.ts';

const root = resolve(import.meta.dirname, '../..');
const outDir = join(root, 'dist/examples/real-estate');
const modules = [
  realEstate,
  { name: 'builder', templates: { page: join(root, 'modules/builder/templates/Page.svelte') } },
];

for (const name of ['default', 'plain']) {
  await buildSiteTheme({ directory: join(root, 'packages', `theme-${name}`), modules, outDir });
}
await buildSiteAdmin({ modules, outDir: join(outDir, 'admin') });
