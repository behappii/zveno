import { sourceNotice } from './source-notice.ts';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import type { InlineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
export type BuildModule = { name: string; templates?: Record<string, string>; optionalTemplates?: Record<string, string>; blocks?: Record<string, string> };
type Options = { packageDir: string; outDir: string; modules: readonly BuildModule[]; blocks: readonly string[] };

const virtualModuleId = 'virtual:zveno-registry';
const resolvedVirtualModuleId = `\0${virtualModuleId}`;

function registryPlugin(options: Options) {
  return {
    name: 'zveno-theme-registry',
    resolveId(id: string) {
      return id === virtualModuleId ? resolvedVirtualModuleId : undefined;
    },
    load(id: string) {
      if (id !== resolvedVirtualModuleId) return undefined;
      const names = new Set<string>();
      for (const module of options.modules) {
        for (const collection of [module.templates, module.optionalTemplates]) {
          for (const key of Object.keys(collection ?? {})) {
            const name = `${module.name}/${key}`;
            if (names.has(name)) throw new Error(`Duplicate template identifier: ${name}`);
            names.add(name);
          }
        }
      }
      const imports: string[] = [];
      const templates: string[] = [];
      const blocks: string[] = [];
      const sources: string[] = [];
      let index = 0;

      for (const module of options.modules) {
        for (const [template, source] of Object.entries({ ...module.templates, ...module.optionalTemplates })) {
          const override = resolve(
            options.packageDir,
            'templates',
            module.name,
            `${template}.svelte`,
          );
          const selected = existsSync(override) ? override : source;
          const variable = `Template${index++}`;
          imports.push(`import ${variable} from ${JSON.stringify(selected)};`);
          const qualifiedName = `${module.name}/${template}`;
          templates.push(`${JSON.stringify(qualifiedName)}: ${variable}`);
          sources.push(`${JSON.stringify(qualifiedName)}: ${JSON.stringify(existsSync(override) ? 'theme' : 'module')}`);
        }
        for (const [block, source] of Object.entries(module.blocks ?? {})) {
          if (!options.blocks.includes(block)) continue;
          const override = resolve(options.packageDir, 'blocks', module.name, `${block}.svelte`);
          const variable = `Block${index++}`;
          imports.push(`import ${variable} from ${JSON.stringify(existsSync(override) ? override : source)};`);
          if (blocks.some((entry) => entry.startsWith(`${JSON.stringify(block)}:`))) {
            throw new Error(`Duplicate block identifier: ${block}`);
          }
          blocks.push(`${JSON.stringify(block)}: ${variable}`);
        }
      }

      return `${imports.join('\n')}
export const templateComponents = { ${templates.join(', ')} };
export const blockComponents = { ${blocks.join(', ')} };
export const templateSources = { ${sources.join(', ')} };`;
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
