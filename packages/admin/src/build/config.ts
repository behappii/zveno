import { sourceNotice } from '../../../theme-kit/src/source-notice.ts';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { InlineConfig, Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { stripRemoteFonts } from './fonts.ts';
import { buildAdminRegistrySource, type AdminBuildModule } from './registry-source.ts';

const adminRoot = resolve(import.meta.dirname, '../..');
const repoRoot = resolve(adminRoot, '../..');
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

function localFontsPlugin(): Plugin {
  return {
    name: 'zveno-admin-local-fonts',
    enforce: 'pre',
    async buildStart() {
      for (const [name, source] of [
        ['LICENSE.txt', 'LICENSE'],
        ['TRADEMARKS.txt', 'TRADEMARKS.md'],
        ['TRADEMARKS.ru.txt', 'TRADEMARKS.ru.md'],
        ['THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES'],
        ['OFL.txt', 'design/fonts/OFL.txt'],
      ] as const) {
        const path = resolve(repoRoot, source);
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

type Options = { modules: readonly AdminBuildModule[]; outDir: string };

export function adminViteConfig({ modules, outDir }: Options): InlineConfig {
  return {
    configFile: false,
    root: adminRoot,
    base: '/admin/',
    plugins: [
      registryPlugin(modules),
      localFontsPlugin(),
      svelte({ configFile: resolve(repoRoot, 'svelte.config.js') }),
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
