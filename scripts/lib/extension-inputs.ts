import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { normalizePath, type Plugin } from 'vite';

const development = /(?:^|[\/._-])(?:tests?|specs?|fixtures?|config|local|env)(?:[\/._-]|$)/i;
const project = resolve(import.meta.dirname, '../..');
const platform = ['node_modules', 'design', 'packages/admin', 'packages/block-kit', 'packages/module-kit', 'packages/theme-kit']
  .map(dir => normalizePath(resolve(project, dir)) + '/');

export type ExtensionSource = string | { directory: string; hasService: boolean };

/** Check the inputs Vite actually resolves, including transitive components and workers. */
export function extensionInputs(source?: ExtensionSource): Plugin | false {
  if (!source) return false;
  const { directory, hasService } = typeof source === 'string' ? { directory: source, hasService: false } : source;
  const root = normalizePath(realpathSync(directory)) + '/';
  const service = hasService && root.toLowerCase() + 'src/service.ts';
  function check(id: string) {
    if (!isAbsolute(id)) return;
    const path = normalizePath(id.split(/[?#]/, 1)[0]);
    if (service && path.toLowerCase() === service) throw new Error('Components cannot import the service entry');
    if (platform.some(prefix => path.startsWith(prefix))) return;
    if (path.startsWith(root)) {
      const part = path.slice(root.length);
      if (part.startsWith('node_modules/') || !development.test(part)) return;
    }
    throw new Error('Unsupported extension input (исходник вне пакета или локальные настройки): ' + path);
  }
  return {
    name: 'zveno-extension-inputs',
    enforce: 'pre',
    load: check,
    buildEnd(error) {
      if (error) return;
      // Vite resolves nested CSS @imports without calling the Rollup load hook.
      for (const id of this.getWatchFiles()) {
        if (/\.(?:css|scss|sass|less|styl|pcss)(?:\?|$)/i.test(id)) check(realpathSync(id.split('?', 1)[0]));
      }
    },
  };
}
