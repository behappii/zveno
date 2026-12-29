import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseExtensionDescriptor } from '@zveno/extension-kit';
import { defineModule } from '@zveno/module-kit';

const [root, outDir] = process.argv.slice(2);
const descriptor = parseExtensionDescriptor(JSON.parse(await readFile(join(root, 'extension.json'), 'utf8')));

if (descriptor.kind === 'theme') {
  const { buildExtensionTheme } = await import('./build-extension-ssr.ts');
  await buildExtensionTheme(root, outDir);
} else {
  const source = { directory: root, hasService: !!descriptor.entrypoints.service };
  const entry = await import(pathToFileURL(join(root, 'src/extension.ts')).href);
  const module = defineModule(entry.default);
  if (module.name !== descriptor.name || module.version !== descriptor.version) throw new Error('Invalid module identity');
  if (descriptor.entrypoints.admin) {
    const { buildExtensionAdmin } = await import('./build-extension-admin.ts');
    await buildExtensionAdmin(module, join(outDir, 'admin'), source);
  }
  if (descriptor.entrypoints.ssr) {
    const { buildExtensionSsr } = await import('./build-extension-ssr.ts');
    await buildExtensionSsr(module, join(outDir, 'ssr'), source);
  }
  if (descriptor.entrypoints.islands) {
    const { buildIslands } = await import('../build-islands.ts');
    await buildIslands([module], join(outDir, 'islands'), undefined, source);
  }
}
