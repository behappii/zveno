import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VERSION } from 'svelte/compiler';
import { build } from 'vite';
import { assertPayloadPath } from '@zveno/extension-kit';
import type { ModuleDefinition } from '@zveno/module-kit';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import { moduleBlocks, moduleTemplates, rendererApiVersion } from '@zveno/theme-kit/registry';
import { sourceNotice } from '@zveno/theme-kit/source-notice';
import { extensionInputs, type ExtensionSource } from './extension-inputs.ts';

type Source = {
  name: string;
  version: string;
  templates: ReadonlyMap<string, string>;
  blocks: ReadonlyMap<string, string>;
  server?: string;
};

function entrySource({ templates, blocks, server }: Source) {
  const imports: string[] = [];
  const table = (files: ReadonlyMap<string, string>) => Array.from(files, ([name, path]) => {
    const id = 'Component' + imports.length;
    imports.push(`import ${id} from ${JSON.stringify(path)};`);
    return `[${JSON.stringify(name)}]: ${id}`;
  }).join(', ');
  const declarations = `export const templates = { ${table(templates)} };
export const blocks = { ${table(blocks)} };`;
  if (server) imports.push(
    `export { render } from ${JSON.stringify(server)};`,
    'export * as internal from "svelte/internal/server";',
    'export * as context from "svelte";',
    'export * as server from "svelte/server";',
  );
  return imports.join('\n') + '\n' + declarations;
}

async function compile(source: Source, outDir: string, root?: ExtensionSource) {
  const entry = 'virtual:zveno-prepared';
  const project = resolve(import.meta.dirname, '../..');
  const inputs = [
    project + '/node_modules/', project + '/packages/theme-kit/', project + '/packages/block-kit/',
    project + '/packages/module-kit/', project + '/design/',
  ];
  if (source.server) inputs.push(resolve(dirname(source.server), '..') + sep);
  // Each factory gets a fresh registry. The theme carries the Svelte server runtime so all
  // separately compiled templates share context, including nested Builder snippets and head.
  const globals: Record<string, string> = { 'virtual:zveno-registry': 'registry' };
  if (!source.server) Object.assign(globals, {
    'svelte/internal/server': 'runtime.internal', 'svelte/server': 'runtime.server', svelte: 'runtime.context',
  });
  const result = await build({
    configFile: false, envDir: false, publicDir: false, logLevel: 'silent',
    root: project,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    resolve: { dedupe: ['svelte', '@zveno/theme-kit', '@zveno/block-kit'] },
    ssr: { noExternal: true, resolve: { conditions: ['module', 'node', 'production'] } },
    plugins: [extensionInputs(root), {
      name: 'zveno-prepared-renderer',
      enforce: 'pre',
      resolveId: id => id === entry ? '\0' + entry : undefined,
      load(id) {
        if (id === '\0' + entry) return entrySource(source);
        if (source.server && isAbsolute(id) && !inputs.some(root => id.startsWith(root))) {
          throw new Error('Исходник за пределами темы и SDK: ' + id);
        }
      },
    }, svelte({ configFile: false, compilerOptions: { dev: false } })],
    esbuild: { legalComments: 'inline', tsconfigRaw: '{}' },
    build: {
      ssr: true, write: false, minify: 'esbuild',
      rollupOptions: {
        input: entry, external: Object.keys(globals),
        output: { format: 'iife', name: 'prepared', globals, inlineDynamicImports: true },
      },
    },
  });
  if (!('output' in result) || result.output.length !== 1 || result.output[0].type !== 'chunk') {
    throw new Error('Для SSR нужен один серверный файл. Вынесите ресурсы в assets/.');
  }
  const chunk = result.output[0];
  // Svelte lazily imports the built-in node:async_hooks for asynchronous rendering.
  if (chunk.imports.some(id => !Object.hasOwn(globals, id)) || chunk.dynamicImports.some(id => id !== 'node:async_hooks')
    || /\.svelte\b|node_modules|import\.meta\.url|file:\/\/|\/(?:home|Users|private|var|tmp)\/[^"'<>\s]*\.[cm]?[tj]s\b/i.test(chunk.code)
    || chunk.code.includes(project) || inputs.some(root => chunk.code.includes(root))) {
    throw new Error('В сборке SSR обнаружены внешние зависимости или ссылки на исходники');
  }
  const metadata = {
    api: rendererApiVersion, compiler: VERSION, kind: source.server ? 'theme' : 'module',
    name: source.name, version: source.version,
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'index.js'), `${sourceNotice}
export const metadata = ${JSON.stringify(metadata)};
export function create(registry, runtime) {
${chunk.code}
return prepared;
}
`);
}

export async function buildExtensionSsr(module: ModuleDefinition, outDir: string, root?: ExtensionSource): Promise<void> {
  const { name, version } = module;
  await compile({ name, version, templates: moduleTemplates([module]), blocks: moduleBlocks([module], []).sources }, outDir, root);
}

async function overrides(root: string) {
  const result = new Map<string, string>();
  const owners = await readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const owner of owners) {
    if (!owner.isDirectory() || !/^[a-z][a-z0-9-]*$/.test(owner.name)) continue;
    const directory = join(root, owner.name);
    for (const file of await readdir(directory, { withFileTypes: true })) {
      if (!file.isFile() || !/^[a-z0-9][a-z0-9-]*\.svelte$/.test(file.name)) continue;
      result.set(owner.name + '/' + file.name.slice(0, -7), join(directory, file.name));
    }
  }
  return result;
}

const notices = new Set(['LICENSE', 'TRADEMARKS.md', 'TRADEMARKS.ru.md', 'THIRD_PARTY_NOTICES']);
function platformAsset(source: string) {
  if (notices.has(source)) return fileURLToPath(new URL('../../' + source, import.meta.url));
  if (source === 'design/fonts') return dirname(fileURLToPath(import.meta.resolve('@zveno/design/fonts/OFL.txt')));
  const id = source.startsWith('design/') ? '@zveno/' + source : source;
  if (!id.startsWith('@zveno/design/')) throw new Error(`Неизвестный ресурс SDK: ${source}`);
  return fileURLToPath(import.meta.resolve(id));
}

async function copyAsset(source: string, root: string, relative: string) {
  const stat = await lstat(source);
  if (stat.isDirectory()) {
    for (const name of await readdir(source)) await copyAsset(join(source, name), root, relative + '/' + name);
    return;
  }
  if (!stat.isFile() || stat.nlink !== 1) throw new Error(`Недопустимый файл темы: ${relative}`);
  assertPayloadPath(relative);
  const target = join(root, relative);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, await readFile(source), { flag: 'wx' });
}

export async function buildExtensionTheme(packageDir: string, outDir: string): Promise<void> {
  const root = await realpath(packageDir);
  const manifest = themeManifestSchema.parse(JSON.parse(await readFile(join(root, 'theme.json'), 'utf8')));
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
    zveno?: { extraAssets?: Record<string, string> };
  };
  const templates = await overrides(join(root, 'templates'));
  for (const name of templates.keys()) if (!manifest.templates.includes(name)) templates.delete(name);
  await compile({
    name: manifest.name, version: manifest.version, templates,
    blocks: await overrides(join(root, 'blocks')), server: join(root, 'src/server.ts'),
  }, join(outDir, 'server'), root);
  await writeFile(join(outDir, 'theme.json'), JSON.stringify(manifest, null, 2) + '\n');
  await copyAsset(join(root, 'assets'), outDir, 'assets');
  // templateAssets belongs to the source build. Prepared modules supply their own styles.
  for (const [name, source] of Object.entries(pkg.zveno?.extraAssets ?? {})) {
    await copyAsset(platformAsset(source), outDir, 'assets/' + name);
  }
}
