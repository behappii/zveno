import { sourceNotice } from '@zveno/theme-kit/source-notice';
import { readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InlineConfig, Plugin } from 'vite';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { stripRemoteFonts } from './fonts.ts';
import { buildAdminRegistrySource, type AdminBuildModule } from './registry-source.ts';

export type { AdminBuildModule } from './registry-source.ts';
export { adminSources } from './registry-source.ts';

const adminRoot = resolve(import.meta.dirname, '../..');
const virtualModuleId = 'virtual:zveno-admin';
const resolvedVirtualModuleId = `\0${virtualModuleId}`;

function registryPlugin(modules: readonly AdminBuildModule[]): Plugin {
  return {
    name: 'zveno-admin-registry',
    resolveId(id) {
      return id === virtualModuleId ? resolvedVirtualModuleId : undefined;
    },
    load(id) {
      return id === resolvedVirtualModuleId ? buildAdminRegistrySource(modules) : undefined;
    },
  };
}

function localAssetsPlugin(projectRoot: string): Plugin {
  return {
    name: 'zveno-admin-local-assets',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        // Vite resolves HTML asset URLs relative to index.html, unlike JS imports.
        const icon = fileURLToPath(import.meta.resolve('@zveno/design/zveno-mark.svg'));
        return html.replace('@zveno/design/zveno-mark.svg', relative(adminRoot, icon).replaceAll('\\', '/'));
      },
    },
    async buildStart() {
      if (this.environment.mode === 'dev') return;
      for (const [name, source] of [
        ['LICENSE.txt', 'LICENSE'],
        ['TRADEMARKS.txt', 'TRADEMARKS.md'],
        ['TRADEMARKS.ru.txt', 'TRADEMARKS.ru.md'],
        ['THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES'],
        ['OFL.txt', fileURLToPath(import.meta.resolve('@zveno/design/fonts/OFL.txt'))],
      ] as const) {
        const path = resolve(projectRoot, source);
        this.addWatchFile(path);
        this.emitFile({ type: 'asset', fileName: `assets/${name}`, source: await readFile(path) });
      }
    },
    transform(code, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      return file.endsWith('/design/system/zveno.css') ? stripRemoteFonts(code) : undefined;
    },
  };
}

type Options = { modules: readonly AdminBuildModule[]; outDir: string; projectRoot?: string };

export function adminViteConfig({ modules, outDir, projectRoot = process.cwd() }: Options): InlineConfig {
  return {
    configFile: false,
    root: adminRoot,
    base: '/admin/',
    plugins: [
      registryPlugin(modules),
      localAssetsPlugin(projectRoot),
      svelte({ configFile: false, preprocess: vitePreprocess() }),
    ],
    esbuild: { legalComments: 'inline' },
    build: {
      outDir: resolve(outDir),
      emptyOutDir: true,
      assetsDir: 'assets',
      rollupOptions: { output: { banner: sourceNotice } },
      // Встроенные data:-адреса запрещены политикой default-src 'self'.
      assetsInlineLimit: 0,
    },
  };
}
