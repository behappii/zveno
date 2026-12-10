import { createEntrySeedSchema, pageTypes, schemaForType } from './modules/cms/src/config.ts';

export const defaultLocale = 'ru';
export const locales = [defaultLocale] as const;
export const contentTypes = pageTypes;
export const taxonomies = [];
export const contentSchemas = Object.fromEntries(contentTypes.map((definition) => [definition.name, schemaForType(definition)]));
export const entrySeedSchema = createEntrySeedSchema(contentTypes, locales);
