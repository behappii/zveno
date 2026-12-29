import { sourceNotice } from './source-notice.ts';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import type { InlineConfig, Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { moduleBlocks, moduleTemplates, type BuildModule } from './registry.ts';

export { moduleTemplates, type BuildModule };

type Options = {
  packageDir: string;
  outDir: string;
  modules: readonly BuildModule[];
  blocks: readonly string[];
  templates?: readonly string[];
};

const virtualModuleId = 'virtual:zveno-registry';
const resolvedVirtualModuleId = `\0${virtualModuleId}`;

function registryPlugin(options: Options): Plugin {
  return {
    name: 'zveno-theme-registry',
    resolveId(id: string) {
      return id === virtualModuleId ? resolvedVirtualModuleId : undefined;
    },
    load(id: string) {
      if (id !== resolvedVirtualModuleId) return undefined;
      const imports: string[] = [];
      const components = new Map<string, string>();
      const templates = new Map<string, string>();
      const blocks = new Map<string, string>();
      const builderBlocks = new Map<string, string>();
      const sources: [string, 'theme' | 'module'][] = [];

      const importComponent = (path: string) => {
        const existing = components.get(path);
        if (existing) return existing;
        const variable = `Component${components.size}`;
        components.set(path, variable);
        imports.push(`import ${variable} from ${JSON.stringify(path)};`);
        return variable;
      };

      for (const [name, source] of moduleTemplates(options.modules)) {
        if (options.templates && !options.templates.includes(name)) continue;
        const override = resolve(options.packageDir, 'templates', `${name}.svelte`);
        const fromTheme = existsSync(override);
        templates.set(name, importComponent(fromTheme ? override : source));
        sources.push([name, fromTheme ? 'theme' : 'module']);
      }
      const catalog = moduleBlocks(options.modules, options.blocks);
      const importBlock = (qualified: string, source: string) => {
        const override = resolve(options.packageDir, 'blocks', `${qualified}.svelte`);
        return importComponent(existsSync(override) ? override : source);
      };
      for (const name of catalog.builder) builderBlocks.set(name, importBlock(name, catalog.sources.get(name)!));
      for (const [key, name] of catalog.blocks) {
        blocks.set(key, builderBlocks.get(name) ?? importBlock(name, catalog.sources.get(name)!));
      }

      const registry = (entries: ReadonlyMap<string, string>) => Array.from(
        entries, ([name, variable]) => `[${JSON.stringify(name)}]: ${variable}`,
      ).join(', ');
      return `${imports.join('\n')}
export const templateComponents = { ${registry(templates)} };
export const blockComponents = { ${registry(blocks)} };
export const builderComponents = { ${registry(builderBlocks)} };
export const templateSources = ${JSON.stringify(Object.fromEntries(sources))};`;
    },
  };
}

export function themeViteConfig(options: Options): InlineConfig { return {
  configFile: false,
  envDir: false,
  plugins: [registryPlugin(options), svelte()],
  ssr: {
    noExternal: true,
  },
  esbuild: { legalComments: 'inline' },
  build: {
    ssr: resolve(options.packageDir, 'src/server.ts'),
    outDir: resolve(options.outDir, 'server'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        format: 'es',
        banner: sourceNotice,
        entryFileNames: 'index.js',
        inlineDynamicImports: true,
      },
    },
  },
}; }
