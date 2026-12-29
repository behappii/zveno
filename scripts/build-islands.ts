import { sourceNotice } from '@zveno/theme-kit/source-notice';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { assertBuildOutputs } from './lib/build-paths.ts';
import { extensionInputs, type ExtensionSource } from './lib/extension-inputs.ts';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, normalizePath, type Plugin, type Rollup } from 'vite';
import type {} from 'vite/types/metadata.d.ts';
import type { ModuleDefinition } from '@zveno/module-kit';
import { moduleIslandDeclarations } from '@zveno/module-kit/islands';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { islandsAssetBase, type IslandAssets, type IslandsManifest } from '@zveno/theme-kit/islands';

export const virtualPrefix = 'virtual:zveno-island:';
const resolvedPrefix = '\0' + virtualPrefix;
const hydrateSource = normalizePath(fileURLToPath(import.meta.resolve('@zveno/theme-kit/hydrate-island')));

type ChunkDependencies = {
  imports: string[];
  css: string[];
  lazy: string[];
};

function trackChunks(graph: Map<string, ChunkDependencies>): Plugin {
  const assetUrls = new Map<string, Set<string>>();

  return {
    name: 'zveno-island-graph',
    configResolved(config) {
      // Vite передаёт один experimental в конфигурации вложенных сборок.
      // Копируем его для этой сборки, где предварительные имена чанков уникальны.
      const localConfig = config as { experimental: typeof config.experimental };
      localConfig.experimental = {
        ...config.experimental,
        // Vite выводит URL worker entry, но не отмечает его в viteMetadata.
        renderBuiltUrl(file, { type, hostId, hostType }): undefined {
          if (type !== 'asset' || hostType !== 'js') return;
          const urls = assetUrls.get(hostId) ?? new Set<string>();
          urls.add(file.split(/[?#]/, 1)[0]);
          assetUrls.set(hostId, urls);
        },
      };
    },
    generateBundle: {
      // Vite удаляет JS-заглушки CSS-импортов после этого хука.
      order: 'pre',
      handler(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue;
          graph.set(chunk.fileName, {
            imports: [...chunk.imports],
            css: [...(chunk.viteMetadata?.importedCss ?? [])],
            lazy: [
              ...chunk.dynamicImports,
              ...chunk.referencedFiles,
              ...(chunk.viteMetadata?.importedAssets ?? []),
              ...(assetUrls.get(chunk.preliminaryFileName) ?? []),
            ],
          });
        }
      },
    },
  };
}

function collectGraph(graph: ReadonlyMap<string, ChunkDependencies>, entry: string): IslandAssets {
  const files = new Set<string>();
  const css = new Set<string>();
  const lazy = new Set<string>();

  function visit(file: string, initial: boolean) {
    if (files.has(file)) return;
    files.add(file);
    const chunk = graph.get(file);
    if (!chunk) return;

    for (const dependency of chunk.imports) visit(dependency, initial);
    for (const stylesheet of chunk.css) {
      files.add(stylesheet);
      if (initial) css.add(stylesheet);
    }
    for (const dependency of chunk.lazy) lazy.add(dependency);
  }

  visit(entry, true);
  for (const dependency of lazy) visit(dependency, false);
  return { entry, css: [...css], files: [...files] };
}

export function islandsPlugin(sources: ReadonlyMap<string, string>): Plugin {
  return {
    name: 'zveno-islands',
    resolveId(id) {
      if (id.startsWith(virtualPrefix) && sources.has(id.slice(virtualPrefix.length))) return '\0' + id;
    },
    load(id) {
      if (!id.startsWith(resolvedPrefix)) return;
      const name = id.slice(resolvedPrefix.length);
      const source = sources.get(name);
      if (!source) return;
      return `import Component from ${JSON.stringify(normalizePath(source))};
import { hydrateIsland } from ${JSON.stringify(hydrateSource)};
hydrateIsland(${JSON.stringify(name)}, Component);`;
    },
  };
}

export async function buildIslands(
  modules: readonly ModuleDefinition[], outDir: string, locales?: readonly string[], prepared?: ExtensionSource,
): Promise<void> {
  const enabled = prepared ? modules : new ModuleRegistry(modules, locales).modules;
  const sources = new Map(enabled.flatMap(moduleIslandDeclarations));
  const manifest: IslandsManifest = { version: 1, islands: {} };

  if (sources.size) {
    const graph = new Map<string, ChunkDependencies>();
    const output: Rollup.OutputOptions = {
      banner: sourceNotice,
      sanitizeFileName: (file) => file.replace(/[^\w./-]/g, '_'),
    };
    const result = await build({
      configFile: false,
      ...(prepared ? { root: resolve(import.meta.dirname, '..'), resolve: { dedupe: ['svelte'] } } : {}),
      base: prepared ? './' : islandsAssetBase,
      envDir: false,
      publicDir: false,
      plugins: [extensionInputs(prepared), islandsPlugin(sources), trackChunks(graph), svelte(prepared ? { configFile: false } : {})],
      worker: {
        format: 'es',
        plugins: () => [extensionInputs(prepared), trackChunks(graph)],
        rollupOptions: { output },
      },
      esbuild: { legalComments: 'inline', ...(prepared ? { tsconfigRaw: '{}' } : {}) },
      build: {
        outDir: resolve(outDir),
        emptyOutDir: true,
        assetsInlineLimit: 0,
        modulePreload: { polyfill: false },
        rollupOptions: {
          input: Object.fromEntries([...sources.keys()].map((name) => [name, virtualPrefix + name])),
          output,
        },
      },
    });
    if (Array.isArray(result) || !('output' in result)) throw new Error('Expected one island build output');
    const emitted = new Set(result.output.map((file) => file.fileName));
    const built = new Map<string, string>();
    for (const chunk of result.output) {
      if (chunk.type === 'chunk' && chunk.isEntry && chunk.facadeModuleId === resolvedPrefix + chunk.name) {
        built.set(chunk.name, chunk.fileName);
      }
    }
    for (const name of sources.keys()) {
      const entry = built.get(name);
      if (!entry || !graph.has(entry)) throw new Error(`Could not build island ${name}`);
      const asset = collectGraph(graph, entry);
      asset.files = asset.files.filter((file) => emitted.has(file) && !file.toLowerCase().endsWith('.map'));
      manifest.islands[name] = asset;
    }
  }

  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

if (import.meta.main) {
  const { sourceOutput, sourceSite } = await import('./lib/site-source.ts');
  const siteConfig = await sourceSite((await import('../site.config.ts')).siteConfig);
  const output = resolve(sourceOutput(), 'islands');
  await assertBuildOutputs([output, join(output, 'manifest.json')]);
  await buildIslands(siteConfig.modules, output, siteConfig.locales);
}
