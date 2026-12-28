import { coreMigrations } from './packages/db/src/core-migrations.ts';
import { defineSiteConfig } from './packages/module-kit/src/index.ts';
import { createCmsModule } from './modules/cms/src/index.ts';
import { locales, defaultLocale } from './site.locales.ts';

export const siteConfig = defineSiteConfig({
  name: 'Zveno',
  locales,
  defaultLocale,
  coreMigrations,
  modules: [createCmsModule()],
});
