import { coreMigrations } from '@zveno/db/core-migrations';
import { defineSiteConfig } from '@zveno/module-kit';
import { createCmsModule } from '@zveno/cms';
import { locales, defaultLocale } from './site.locales.ts';

export const siteConfig = defineSiteConfig({
  name: 'Zveno',
  locales,
  defaultLocale,
  coreMigrations,
  modules: [createCmsModule()],
});
