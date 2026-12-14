import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { siteConfig } from '../../site.config.ts';
import { stripRemoteFonts } from './src/build/fonts.ts';
import { buildAdminRegistrySource } from './src/build/registry-source.ts';

const repoRoot = resolve(import.meta.dirname, '../..');
const virtualModuleId = 'virtual:zveno-admin';
const resolvedVirtualModuleId = `\0${virtualModuleId}`;

function registryPlugin(): Plugin {
  return {
    name: 'zveno-admin-registry',
    resolveId(id) {
      return id === virtualModuleId ? resolvedVirtualModuleId : undefined;
    },
    load(id) {
      return id === resolvedVirtualModuleId ? buildAdminRegistrySource(siteConfig.modules) : undefined;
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

export default defineConfig({
  root: import.meta.dirname,
  base: '/admin/',
  plugins: [
    registryPlugin(),
    localFontsPlugin(),
    svelte({ configFile: resolve(repoRoot, 'svelte.config.js') }),
  ],
  build: {
    outDir: resolve(repoRoot, 'dist/admin'),
    emptyOutDir: true,
    assetsDir: 'assets',
    // Встроенные data:-адреса запрещены политикой default-src 'self'.
    assetsInlineLimit: 0,
  },
});
