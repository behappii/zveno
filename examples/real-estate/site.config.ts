import { withBuilder } from '../../modules/builder/src/index.ts';
import { coreMigrations } from '../../packages/db/src/core-migrations.ts';
import { defineSiteConfig } from '../../packages/module-kit/src/index.ts';
import { realEstate } from './index.ts';

export const siteConfig = defineSiteConfig({
  name: 'Квартиры у моря',
  locales: ['ru'],
  defaultLocale: 'ru',
  coreMigrations,
  modules: withBuilder([realEstate]),
});
