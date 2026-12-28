import { contentTypes, createEntrySeedSchema, schemaForType } from '@zveno/cms/config';
import { defaultLocale, locales } from './site.locales.ts';

export { contentTypes, taxonomies } from '@zveno/cms/config';
export { defaultLocale, locales };

export const contentSchemas = Object.fromEntries(contentTypes.map((definition) => [definition.name, schemaForType(definition)]));
export const entrySeedSchema = createEntrySeedSchema(contentTypes, locales);
