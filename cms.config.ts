import { contentTypes, createEntrySeedSchema, schemaForType } from './modules/cms/src/config.ts';
import { defaultLocale, locales } from './site.locales.ts';

export { contentTypes, taxonomies } from './modules/cms/src/config.ts';
export { defaultLocale, locales };

export const contentSchemas = Object.fromEntries(contentTypes.map((definition) => [definition.name, schemaForType(definition)]));
export const entrySeedSchema = createEntrySeedSchema(contentTypes, locales);
