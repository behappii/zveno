import { contentTypes, createEntrySeedSchema, schemaForType } from './modules/cms/src/config.ts';

export { contentTypes, taxonomies } from './modules/cms/src/config.ts';

export const defaultLocale = 'ru';
export const locales = [defaultLocale, 'en'] as const;
export const contentSchemas = Object.fromEntries(contentTypes.map((definition) => [definition.name, schemaForType(definition)]));
export const entrySeedSchema = createEntrySeedSchema(contentTypes, locales);
