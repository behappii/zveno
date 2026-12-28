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

export function withBuilder(
  modules: readonly ModuleDefinition[],
  options: { store?: BuilderStore } = {},
): ModuleDefinition[] {
  if (modules.some(({ name }) => name === 'builder')) throw new Error('Duplicate module: builder');

  const module = defineModule({
    name: 'builder',
    version: '1.0.0',
    publicPrefixes: ['pages'],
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
    blocks: builderComponents,
    builder: { blocks: builderBlocks },
    register(app, context) {
      if (options.store instanceof PostgresBuilderStore && options.store.db !== context.db) {
        throw new Error('PostgresBuilderStore must use the same database instance as the application.');
      }
      assertTargetPathsAvailable(targets, siteModules, context.site.locales);
      registerBuilderApi(app, context, storeFor(context), catalog, targets);
    },
    public(app, context) {
      return registerBuilderPublic(app, context, storeFor(context), catalog, targets);
    },
  });
  const siteModules = [...modules.map((owner) => owner.builder?.activate?.(owner) ?? owner), module];
  const catalog = collectBlocks(siteModules);
  const targets = collectTargets(siteModules);
  for (const target of targets.values()) module.publicPrefixes.push(target.path.split('/')[1]);
  const storeFor = (context: ModuleContext): BuilderStore =>
    options.store ?? new PostgresBuilderStore(context.db as Database, context.media);
  return siteModules;
}
