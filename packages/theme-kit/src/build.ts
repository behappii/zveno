import { sourceNotice } from './source-notice.ts';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import type { InlineConfig, Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { collectBlockAliases } from '@zveno/module-kit/registry';
export type BuildModule = {
  name: string;
  templates?: Readonly<Record<string, string>>;
  optionalTemplates?: Readonly<Record<string, string>>;
  blocks?: Readonly<Record<string, string>>;
  blockAliases?: Readonly<Record<string, string>>;
  builder?: { blocks?: readonly { name: string }[] };
};
type Options = {
  packageDir: string;
  outDir: string;
  modules: readonly BuildModule[];
  blocks: readonly string[];
  templates?: readonly string[];
};

const virtualModuleId = 'virtual:zveno-registry';
const resolvedVirtualModuleId = `\0${virtualModuleId}`;

export function moduleTemplates(modules: readonly BuildModule[]): ReadonlyMap<string, string> {
  const templates = new Map<string, string>();
  for (const module of modules) {
    for (const collection of [module.templates, module.optionalTemplates]) {
      for (const [key, source] of Object.entries(collection ?? {})) {
        const name = `${module.name}/${key}`;
        if (templates.has(name)) throw new Error(`Duplicate template identifier: ${name}`);
        templates.set(name, source);
      }
    }
  }
  return templates;
}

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
      const aliases = collectBlockAliases(options.modules);
      const selected = new Set(options.blocks);
      const blockSources = new Map<string, string>();
      const importBlock = (qualified: string, source: string) => {
        const override = resolve(options.packageDir, 'blocks', `${qualified}.svelte`);
        return importComponent(existsSync(override) ? override : source);
      };
      for (const module of options.modules) {
        const builderNames = new Set<string>();
        for (const { name } of module.builder?.blocks ?? []) {
          const qualified = `${module.name}/${name}`;
          if (builderBlocks.has(qualified)) throw new Error(`Duplicate builder block identifier: ${qualified}`);
          const source = module.blocks?.[name];
          if (!module.blocks || !Object.hasOwn(module.blocks, name) || !source) {
            throw new Error(`Missing component for builder block: ${qualified}`);
          }
          builderBlocks.set(qualified, importBlock(qualified, source));
          builderNames.add(name);
        }
        for (const [block, source] of Object.entries(module.blocks ?? {})) {
          const qualified = `${module.name}/${block}`;
          if (blockSources.has(qualified)) throw new Error(`Duplicate block identifier: ${qualified}`);
          blockSources.set(qualified, source);
          // Older non-Builder modules exposed local names directly to short-key manifests.
          if (module.blockAliases === undefined && !block.includes('/') && !builderNames.has(block) && selected.has(block)) {
            if (aliases.has(block)) throw new Error(`Duplicate block identifier: ${block}`);
            aliases.set(block, qualified);
          }
        }
      }
      for (const [alias, qualified] of aliases) {
        if (selected.has(qualified)) selected.add(alias);
      }
      for (const key of selected) {
        const qualified = aliases.get(key) ?? key;
        const source = blockSources.get(qualified);
        if (source) blocks.set(key, builderBlocks.get(qualified) ?? importBlock(qualified, source));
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
