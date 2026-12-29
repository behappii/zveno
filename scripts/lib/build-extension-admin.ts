import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { adminSources } from '@zveno/admin/build';
import type { ModuleDefinition } from '@zveno/module-kit';
import { sourceNotice } from '@zveno/theme-kit/source-notice';
import { build, normalizePath, type Plugin } from 'vite';
import { extensionInputs, type ExtensionSource } from './extension-inputs.ts';

const apiPath = fileURLToPath(import.meta.resolve('@zveno/admin/api'));
const kitPath = normalizePath(fileURLToPath(import.meta.resolve('@zveno/admin')));
const hostPath = resolve(dirname(apiPath), 'host.ts');
const adminRoot = resolve(dirname(apiPath), '../..');
const entry = '\0virtual:zveno-page-entry';
const services = '\0virtual:zveno-host-services';

// Ссылки на сервисы живут в ES-модуле пакета. Включая ApiFailure из
// @zveno/admin/api, чтобы проверки instanceof работали между двумя сборками.
const bindings = 'api, ApiFailure, can, canLeave, link, location, navigate, navigateUnguarded, session, setNavigationGuard';

function pagePlugin(module: ModuleDefinition): Plugin {
  const { pages } = adminSources([module]);
  if (!pages.length) throw new Error(`No admin pages in ${module.name}`);
  const loaders = pages.map(({ path, component }) =>
    `[${JSON.stringify(path)}, () => import(${JSON.stringify(component)})]`);
  return {
    name: 'zveno-extension-admin',
    enforce: 'pre',
    resolveId(id) {
      if (id === entry || id === services) return id;
    },
    transform(_code, id) {
      // Точка входа набора UI содержит только реэкспорты. Не подключаем стили
      // и зависимости всех компонентов к странице, которой нужен один из них.
      if (id === kitPath) return { moduleSideEffects: false };
    },
    load(id) {
      if (id === apiPath || id === hostPath) return `export * from ${JSON.stringify(services)};`;
      if (id === services) return `
        export let ${bindings};
        export function connect(context) { ({ ${bindings} } = context); }
      `;
      if (id === entry) return `
        import { mount as render, unmount } from 'svelte';
        import { connect } from ${JSON.stringify(services)};
        const pages = new Map([${loaders.join(',')}]);
        export async function mount(target, context) {
          if (context.version !== '0.1.0') throw new Error('Unsupported admin API');
          const load = pages.get(context.page);
          if (!load) throw new Error('Unknown admin page');
          connect(context);
          const { default: Page } = await load();
          if (context.signal.aborted) return () => {};
          const instance = render(Page, { target, props: { params: context.params } });
          return () => unmount(instance);
        }
      `;
    },
  };
}

export async function buildExtensionAdmin(module: ModuleDefinition, outDir: string, root?: ExtensionSource) {
  let pageIndex = 0;
  return build({
    configFile: false,
    envDir: false,
    publicDir: false,
    root: adminRoot,
    base: './',
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    resolve: {
      conditions: ['svelte', 'module', 'browser', 'production'],
      dedupe: ['svelte', '@zveno/admin', '@zveno/module-kit', '@zveno/design', '@zveno/block-kit'],
    },
    worker: { plugins: () => [extensionInputs(root)] },
    plugins: [
      extensionInputs(root),
      pagePlugin(module),
      svelte({
        configFile: false,
        preprocess: vitePreprocess(),
        compilerOptions: { dev: false, cssHash: ({ css, hash }) => `ext-${module.name}-${hash(css)}` },
      }),
    ],
    esbuild: { legalComments: 'inline', tsconfigRaw: '{}' },
    build: {
      outDir: resolve(outDir),
      emptyOutDir: false,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      rollupOptions: {
        input: entry,
        preserveEntrySignatures: 'allow-extension',
        output: {
          // Объединяем мелкие зависимости, но оставляем каждую страницу
          // отдельной точкой ленивой загрузки, даже если она очень мала.
          experimentalMinChunkSize: 8 * 1024,
          onlyExplicitManualChunks: true,
          manualChunks(id, { getModuleInfo }) {
            if (getModuleInfo(id)?.dynamicImporters.includes(entry)) return `page-${pageIndex++}`;
          },
          banner: sourceNotice,
          entryFileNames: 'index.js',
          chunkFileNames: 'chunks/p-[hash].js',
          assetFileNames: 'chunks/a-[hash][extname]',
          hashCharacters: 'hex',
        },
      },
    },
  });
}
