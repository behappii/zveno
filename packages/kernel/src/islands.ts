import type { FastifyInstance } from 'fastify';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { z } from 'zod';
import type { IslandServices, ModuleDefinition, ReleaseAssets } from '@zveno/module-kit';
import { moduleIslandDeclarations } from '@zveno/module-kit/islands';
import { islandsAssetBase, renderIsland, type IslandAssets } from '@zveno/theme-kit/islands';
import { mimeTypes } from './static.ts';

const manifestName = 'manifest.json';
const buildManifest = z.object({
  version: z.literal(1),
  islands: z.record(z.string(), z.unknown()),
});
const assetPath = z.string().refine((path) =>
  path !== manifestName && !path.toLowerCase().endsWith('.map')
  && path.split('/').every((part) => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..'),
  'Expected a relative island asset path',
);
const islandAssets = z.object({
  entry: assetPath.refine((file) => file.endsWith('.js')),
  css: z.array(assetPath.refine((file) => file.endsWith('.css'))),
  files: z.array(assetPath),
}).refine(({ entry, css, files }) => {
  const allowed = new Set(files);
  return allowed.has(entry) && css.every((file) => allowed.has(file));
}, 'Island graph must include its entry and CSS files');

async function buildFile(root: string, file: string): Promise<string> {
  const path = join(root, file);
  // Запрещаем псевдонимы, через которые можно открыть чужой файл или манифест.
  if (await realpath(path) !== path || !(await stat(path)).isFile()) {
    throw new Error(`Invalid island build file: ${file}`);
  }
  return path;
}

function buildError(name: string, cause: unknown): Error {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new Error(`Invalid build for island ${name}. Run bun run islands:build. ${reason}`, { cause });
}

async function loadManifest(dir: string, names: string[]) {
  try {
    const root = await realpath(dir);
    const path = await buildFile(root, manifestName);
    const manifest = buildManifest.parse(JSON.parse(await readFile(path, 'utf8')));
    return { root, manifest };
  } catch (cause) {
    throw buildError(names.join(', '), cause);
  }
}

export async function registerIslands(
  app: FastifyInstance,
  modules: readonly ModuleDefinition[],
  dir: string,
  runtime?: ReleaseAssets,
): Promise<(moduleName: string) => IslandServices> {
  const declarations = runtime ? [] : modules.flatMap(moduleIslandDeclarations);
  const active = new Map<string, IslandAssets>();
  const bases = new Map<string, string>();

  if (runtime) {
    for (const module of modules) {
      const pack = runtime.modules.get(module.name);
      if (!pack?.islands) continue;
      const names = Object.keys(module.islands ?? {}).map(local => module.name + '.' + local);
      const { manifest } = await loadManifest(join(pack.directory, 'islands'), names);
      if (Object.keys(manifest.islands).length !== names.length) throw new Error('Unexpected packaged island');
      for (const name of names) {
        const assets = islandAssets.parse(manifest.islands[name]);
        if (!/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(name)
          || assets.files.some(file => !pack.files.has('islands/' + file))) {
          throw new Error('Missing packaged island asset for ' + name);
        }
        active.set(name, assets);
        bases.set(name, pack.base + 'islands/');
      }
    }
  }

  if (declarations.length) {
    const { root, manifest } = await loadManifest(dir, declarations.map(([name]) => name));
    const allowed = new Map<string, string>();
    for (const [name] of declarations) {
      try {
        const assets = islandAssets.parse(manifest.islands[name]);
        for (const file of assets.files) {
          const url = islandsAssetBase + file;
          if (allowed.has(url)) continue;
          await buildFile(root, file);
          allowed.set(url, file);
        }
        active.set(name, assets);
      } catch (cause) {
        throw buildError(name, cause);
      }
    }

    app.get(`${islandsAssetBase}*`, async (request, reply) => {
      const file = allowed.get(request.raw.url?.split('?', 1)[0] ?? '');
      if (!file) return reply.callNotFound();
      try {
        const content = await readFile(await buildFile(root, file));
        const hashed = /-[\w-]{8}\.[\w]+$/.test(file);
        return reply
          .header('X-Content-Type-Options', 'nosniff')
          .header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
          .type(mimeTypes[extname(file).toLowerCase()] ?? 'application/octet-stream')
          .send(content);
      } catch {
        return reply.callNotFound();
      }
    });
  }

  return (moduleName) => ({
    render(name, props, ssrBody) {
      const id = `${moduleName}.${name}`;
      const assets = active.get(id);
      if (!assets) throw new Error(`Island ${id} is not declared by module ${moduleName}`);
      return renderIsland(id, props, ssrBody, assets, bases.get(id));
    },
  });
}
