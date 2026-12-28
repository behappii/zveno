import { withBuilder } from '@zveno/builder';
import { coreMigrations } from '@zveno/db/core-migrations';
import { defineSiteConfig } from '@zveno/module-kit';
import { realEstate } from './index.ts';

export const siteConfig = defineSiteConfig({
  name: 'Квартиры у моря',
  locales: ['ru'],
  defaultLocale: 'ru',
  coreMigrations,
  modules: withBuilder([realEstate]),
});
