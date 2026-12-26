import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { initialFiles } from './lib/initial-files.ts';
import { realEstate } from '../examples/real-estate/index.ts';
import { siteConfig } from '../examples/real-estate/site.config.ts';
import { withBuilder } from '../modules/builder/src/index.ts';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { adminViteConfig } from '../packages/admin/src/build/config.ts';
import type { ModuleDefinition } from '../packages/module-kit/src/index.ts';

async function measure(modules: readonly ModuleDefinition[]) {
  const config = adminViteConfig({ modules, outDir: 'dist/measure-admin' });
  const result = await build({ ...config, logLevel: 'error', build: { ...config.build, write: false } });
  if (!('output' in result)) throw new Error('Expected a single application build');

  const initial = initialFiles(result.output);
  const sizes = () => ({ js: 0, jsGzip: 0, css: 0, cssGzip: 0 });
  const first = sizes();
  const total = sizes();
  for (const file of result.output) {
    const name = file.fileName;
    if (file.type !== 'chunk' && !name.endsWith('.css')) continue;
    const bytes = file.type === 'chunk' ? file.code : file.source;
    const kind = file.type === 'chunk' ? 'js' : 'css';
    const gzip = gzipSync(bytes).byteLength;
    for (const group of initial.has(name) ? [first, total] : [total]) {
      group[kind] += Buffer.byteLength(bytes);
      group[`${kind}Gzip`] += gzip;
    }
  }
  return { initial: first, total };
}

console.log(JSON.stringify({
  builder: await measure(siteConfig.modules),
  builderWithCms: await measure(withBuilder([createCmsModule(), realEstate])),
}, null, 2));
