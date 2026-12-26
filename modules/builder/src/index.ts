import { fileURLToPath } from 'node:url';
import { collectBlocks } from '../../../packages/block-kit/src/catalog.ts';
import type { Database } from '../../../packages/db/src/index.ts';
import { defineModule, type ModuleContext, type ModuleDefinition } from '../../../packages/module-kit/src/index.ts';
import { registerBuilderApi } from './api.ts';
import { builderAdmin } from './admin.ts';
import { builderBlocks, builderComponents } from './blocks.ts';
import { registerBuilderPublic } from './public.ts';
import { builderMigrations } from './schema.ts';
import { PostgresBuilderStore } from './store-postgres.ts';
import type { BuilderStore } from './store.ts';
import { collectTargets } from './targets.ts';

export function withBuilder(
  modules: readonly ModuleDefinition[],
  options: { store?: BuilderStore } = {},
): ModuleDefinition[] {
  if (modules.some(({ name }) => name === 'builder')) throw new Error('Duplicate module: builder');

  const module = defineModule({
    name: 'builder',
    version: '1.0.0',
    migrations: builderMigrations,
    admin: builderAdmin,
    async mediaUsage(mediaId, context) {
      const entries = await storeFor(context).findByMediaId(mediaId);
      return entries.map(({ id, title, locale }) => context.site.locales.includes(locale)
        ? { label: `${title} (${locale.toUpperCase()})`, href: `/admin/builder/pages/${id}` }
        : { label: 'Используется в недоступном документе конструктора' });
    },
    permissions: [
      { name: 'builder.edit', minRole: 'editor' },
      { name: 'builder.publish', minRole: 'admin' },
    ],
    templates: { page: fileURLToPath(new URL('../templates/Page.svelte', import.meta.url)) },
    blocks: builderComponents,
    builder: { blocks: builderBlocks },
    register(app, context) {
      registerBuilderApi(app, context, storeFor(context), catalog, targets);
    },
    public(app, context) {
      return registerBuilderPublic(app, context, storeFor(context), catalog, targets);
    },
  });
  const siteModules = [...modules.map((owner) => owner.builder?.activate?.(owner) ?? owner), module];
  const catalog = collectBlocks(siteModules);
  const targets = collectTargets(siteModules);
  const storeFor = (context: ModuleContext): BuilderStore =>
    options.store ?? new PostgresBuilderStore(context.db as Database);
  return siteModules;
}
