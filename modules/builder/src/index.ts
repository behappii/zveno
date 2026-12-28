import { fileURLToPath } from 'node:url';
import { collectBlocks } from '@zveno/block-kit/catalog';
import type { Database } from '@zveno/db';
import { defineModule, type ModuleContext, type ModuleDefinition } from '@zveno/module-kit';
import { registerBuilderApi } from './api.ts';
import { builderAdmin } from './admin.ts';
import { builderBlocks, builderComponents } from './blocks.ts';
import { registerBuilderPublic } from './public.ts';
import { builderMigrations } from './schema.ts';
import { PostgresBuilderStore } from './store-postgres.ts';
import type { BuilderStore } from './store.ts';
import { assertTargetPathsAvailable, collectTargets } from './targets.ts';

function activateOwners(modules: readonly ModuleDefinition[]) {
  const names = new Set(['builder']);
  for (const { name } of modules) {
    if (names.has(name)) throw new Error(`Duplicate module: ${name}`);
    names.add(name);
  }
  return modules.map(owner => {
    const name = owner.name;
    const active = owner.builder?.activate?.(owner) ?? owner;
    if (active.name !== name) throw new Error(`Builder activation renamed module ${name} to ${active.name}`);
    return active;
  });
}

// Capture the inputs used as keys or paths, even when a caller later mutates the arrays in place.
function declarations({ blocks, builder }: ModuleDefinition) {
  return [
    ...(builder?.blocks ?? []).map(block => ({ definition: block, name: block.name, path: blocks?.[block.name] })),
    ...(builder?.targets ?? []).map(target => ({ definition: target, name: target.name, path: target.path })),
  ];
}

function assembleCatalog(owners: readonly ModuleDefinition[]) {
  const catalog = collectBlocks(owners);
  const targets = collectTargets(owners);
  const publicPrefixes = ['pages', ...Array.from(targets.values(), target => target.path.split('/')[1])];
  const providers = new Map(owners.filter(owner => owner.builder).map(owner => [owner.name, declarations(owner)]));

  const validateComposition: NonNullable<ModuleDefinition['validateComposition']> = ({ modules, locales }) => {
    // Dropping a provider after composition would keep its loaders and public routes alive.
    const remaining = new Map(providers);
    for (const owner of modules) {
      if (!owner.builder) continue;
      const selected = remaining.get(owner.name);
      const current = declarations(owner);
      if (!selected || selected.length !== current.length || current.some(({ definition, name, path }, i) =>
        definition !== selected[i].definition || name !== selected[i].name || path !== selected[i].path)) {
        throw new Error(`Builder provider ${owner.name} changed. Call withBuilder with the final module list.`);
      }
      remaining.delete(owner.name);
    }
    for (const name of remaining.keys()) {
      throw new Error(`Builder provider ${name} removed. Call withBuilder with the final module list.`);
    }
    if (locales.length) assertTargetPathsAvailable(targets, modules, locales);
  };
  return { catalog, targets, publicPrefixes, validateComposition };
}

export function withBuilder(
  modules: readonly ModuleDefinition[],
  options: { store?: BuilderStore } = {},
): ModuleDefinition[] {
  const owners = activateOwners(modules);
  const builder = {
    name: 'builder',
    version: '1.0.0',
    blocks: builderComponents,
    builder: { blocks: builderBlocks },
  };
  const { catalog, targets, publicPrefixes, validateComposition } = assembleCatalog([...owners, builder]);
  const storeFor = (context: ModuleContext): BuilderStore =>
    options.store ?? new PostgresBuilderStore(context.db as Database, context.media);

  const module = defineModule({
    ...builder,
    publicPrefixes,
    validateComposition,
    migrations: builderMigrations,
    admin: builderAdmin,
    async mediaUsage(mediaId, context, permissions) {
      const entries = await storeFor(context).findByMediaId(mediaId, context);
      return entries.map(({ id, title, locale, kind, key }) => permissions?.includes('builder.edit')
        && context.site.locales.includes(locale) && (kind === 'page' || targets.has(key))
        ? { label: `${title} (${locale.toUpperCase()})`, href: `/admin/builder/pages/${id}` }
        : { label: 'Используется в недоступном документе конструктора' });
    },
    permissions: [
      { name: 'builder.edit', minRole: 'editor' },
      { name: 'builder.publish', minRole: 'admin' },
    ],
    templates: { page: fileURLToPath(new URL('../templates/Page.svelte', import.meta.url)) },
    templateSamples: {
      page({ locale }) {
        const russian = locale.startsWith('ru');
        return {
          entry: null,
          builderPage: {
            title: russian ? 'Страница конструктора' : 'Builder page',
            roots: [{ type: 'builder/text', props: { text: russian ? 'Пример текста' : 'Sample text' } }],
          },
        };
      },
    },
    register(app, context) {
      if (options.store instanceof PostgresBuilderStore && options.store.db !== context.db) {
        throw new Error('PostgresBuilderStore must use the same database instance as the application.');
      }
      registerBuilderApi(app, context, storeFor(context), catalog, targets);
    },
    public(app, context) {
      return registerBuilderPublic(app, context, storeFor(context), catalog, targets);
    },
  });
  return [...owners, module];
}
