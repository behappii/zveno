import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { ModuleDefinition, SiteContext } from '@zveno/module-kit';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import type { TemplateProps, ThemeRenderer } from '@zveno/theme-kit';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import { moduleBlocks, moduleTemplates, rendererApiVersion } from '@zveno/theme-kit/registry';
import type { LoadedTheme } from '../theme-loader.ts';
import { probeTheme } from './probe.ts';

type Component = (...args: never[]) => unknown;
const callable = z.custom<Component>(value => typeof value === 'function');
const components = z.record(z.string().regex(/^[a-z][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/), callable);
const bundle = z.object({
  metadata: z.strictObject({
    api: z.literal(rendererApiVersion), compiler: z.string().regex(/^5\.\d+\.\d+$/),
    kind: z.enum(['theme', 'module']), name: z.string(), version: z.string(),
  }),
  create: z.custom<(registry: Registry, runtime?: unknown) => unknown>(value => typeof value === 'function'),
});
const renderers = z.strictObject({ templates: components, blocks: components });
const namespace = z.custom<object>(value => value !== null && typeof value === 'object' && !Array.isArray(value));
const themeRenderers = renderers.extend({
  render: z.custom<ThemeRenderer>(value => typeof value === 'function'),
  internal: namespace, server: namespace, context: namespace,
});

type Registry = {
  templateComponents: Record<string, Component>;
  blockComponents: Record<string, Component>;
  builderComponents: Record<string, Component>;
  templateSources: Record<string, 'theme' | 'module'>;
};

export class ReleaseRendererMismatch extends Error {}

async function load(path: string, kind: 'theme' | 'module', { name, version }: { name: string; version: string }) {
  if (!isAbsolute(path)) throw new Error(`Ожидался абсолютный путь SSR для ${name}`);
  const result = bundle.safeParse(await import(pathToFileURL(path).href));
  if (!result.success || result.data.metadata.kind !== kind || result.data.metadata.name !== name
    || result.data.metadata.version !== version) {
    throw new ReleaseRendererMismatch(`Несовместимый выпуск ${kind}/${name}@${version}. Пересоберите пакет с SDK SSR ${rendererApiVersion}.`);
  }
  return result.data;
}

function checkNames(owner: string, actual: Record<string, Component>, expected: ReadonlyMap<string, string>) {
  const keys = Object.keys(actual);
  if (keys.length !== expected.size || keys.some(name => !expected.has(name))) {
    throw new Error(`Компоненты SSR не соответствуют объявлениям модуля ${owner}`);
  }
}

/** Only import files from the same approved, read-only snapshot, after all integrity checks. */
export async function loadReleaseTheme(
  themeDir: string, modules: readonly ModuleDefinition[], ssr: ReadonlyMap<string, string>,
  assetBases: ReadonlyMap<string, string> = new Map(),
  site: SiteContext = { name: 'Zveno', locales: ['und'], defaultLocale: 'und' },
): Promise<LoadedTheme> {
  const source = themeManifestSchema.parse(JSON.parse(await readFile(resolve(themeDir, 'theme.json'), 'utf8')));
  const { name, version, archiveMode } = source;
  const { requiredTemplates } = new ModuleRegistry(modules, site.locales);
  const declared = new Set(moduleTemplates(modules).keys());
  const catalog = moduleBlocks(modules, source.blocks);
  const owners = new Map(modules.map(module => [module.name, module]));
  for (const owner of ssr.keys()) if (!owners.has(owner)) throw new Error(`Неизвестный модуль SSR: ${owner}`);

  const registry: Registry = {
    templateComponents: Object.create(null), blockComponents: Object.create(null),
    builderComponents: Object.create(null), templateSources: Object.create(null),
  };
  const entry = await load(resolve(themeDir, 'server/index.js'), 'theme', source);
  const theme = themeRenderers.parse(entry.create(registry));
  for (const key of Object.keys(theme.templates)) {
    if (!source.templates.includes(key)) throw new Error(`Шаблон ${key} не объявлен в теме ${name}`);
    // Older server-only modules can ask for an optional theme template via supports().
    const owner = key.split('/', 1)[0];
    if (owners.has(owner) && !ssr.has(owner)) declared.add(key);
  }

  const fallback: Record<string, Component> = Object.create(null);
  const blocks: Record<string, Component> = Object.create(null);
  for (const [owner, path] of ssr) {
    const module = owners.get(owner)!;
    const renderer = await load(path, 'module', module);
    if (renderer.metadata.compiler !== entry.metadata.compiler) {
      throw new ReleaseRendererMismatch(`Несовместимые версии Svelte у ${owner} и ${name}. Пересоберите оба пакета одной версией SDK.`);
    }
    const prepared = renderers.parse(renderer.create(registry, theme));
    checkNames(owner, prepared.templates, moduleTemplates([module]));
    checkNames(owner, prepared.blocks, moduleBlocks([module], []).sources);
    Object.assign(fallback, prepared.templates);
    Object.assign(blocks, prepared.blocks);
  }

  // Optional templates have no startup samples. Keep both choices available and switch
  // only the failing render, including its async continuations and templateSources.
  const required = new Set(requiredTemplates.map(item => item.name));
  const optionalOverrides = new Set<string>();
  const useModule = new AsyncLocalStorage<string>();
  for (const key of declared) {
    const component = theme.templates[key] ?? fallback[key];
    if (!component) continue; // An optional X2 template may only have a module-native HTML fallback.
    if (!required.has(key) && theme.templates[key] && fallback[key]) {
      optionalOverrides.add(key);
      Object.defineProperty(registry.templateComponents, key, {
        enumerable: true, get: () => useModule.getStore() === key ? fallback[key] : component,
      });
      Object.defineProperty(registry.templateSources, key, {
        enumerable: true, get: () => useModule.getStore() === key ? 'module' : 'theme',
      });
      continue;
    }
    registry.templateComponents[key] = component;
    registry.templateSources[key] = theme.templates[key] ? 'theme' : 'module';
  }
  function block(key: string) {
    const component = theme.blocks[key] ?? blocks[key];
    if (!component) throw new Error(`Нет совместимого компонента SSR для блока ${key}`);
    return component;
  }
  for (const key of catalog.builder) registry.builderComponents[key] = block(key);
  for (const [alias, key] of catalog.blocks) registry.blockComponents[alias] = block(key);

  // Expose only templates supported by this composition. Keep the signed theme.json untouched.
  const manifest = { ...source, templates: Object.keys(registry.templateComponents) };
  const loaded: LoadedTheme = {
    name, version, manifest, archiveMode, assetsDir: resolve(themeDir, 'assets'), ssrFiles: [...ssr.values()],
    assetBase: `/themes/${name}/${version}/assets`,
    supports: key => Object.hasOwn(registry.templateComponents, key),
    async render(template, props) {
      const owner = template.split('/', 1)[0];
      const moduleAssetBase = assetBases.get(owner)?.replace(/\/$/, '');
      const render = () => theme.render(template, { ...(props as TemplateProps), moduleAssetBase });
      if (!optionalOverrides.has(template)) return render();
      const checkedRender = async () => {
        const result = await render();
        if (typeof result?.head !== 'string' || typeof result.body !== 'string') {
          throw new Error(`Тема вернула неверный результат рендера для ${template}`);
        }
        return result;
      };
      try { return await checkedRender(); }
      catch { return useModule.run(template, checkedRender); }
    },
  };
  for (const requirement of requiredTemplates) {
    const key = requirement.name;
    const probe = () => probeTheme(loaded, [requirement], site);
    try {
      await probe();
    } catch (reason) {
      const error = (cause: unknown) => new Error(
        `Не удалось отрисовать ${key} с темой ${name}@${version}. Установите совместимый выпуск темы или модуля.`,
        { cause },
      );
      if (!theme.templates[key] || !fallback[key]) throw error(reason);
      registry.templateComponents[key] = fallback[key];
      registry.templateSources[key] = 'module';
      try { await probe(); } catch (cause) { throw error(cause); }
    }
  }
  return loaded;
}
