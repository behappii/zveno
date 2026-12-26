import { z } from 'zod';
import { MAX_DB_INTEGER } from '../../../packages/module-kit/src/index.ts';
import { slugPattern } from './paths.ts';
import type { TaxonomyDefinition } from './taxonomies/types.ts';
import {
  defineType,
  type ContentField,
  type ContentTypeDefinition,
} from './types.ts';

export const pageTypes = [
  defineType({
    name: 'page',
    label: 'Страница',
    fields: [
      { name: 'subtitle', label: 'Подзаголовок', type: 'text' },
    ],
  }),
] as const satisfies readonly ContentTypeDefinition[];

export const postTypes = [
  defineType({
    name: 'post',
    label: 'Запись',
    fields: [
      { name: 'excerpt', label: 'Анонс', type: 'textarea' },
      { name: 'kind', label: 'Метка', type: 'text' },
      { name: 'imageMediaId', label: 'Обложка', type: 'number' },
    ],
  }),
] as const satisfies readonly ContentTypeDefinition[];

export const contentTypes = [...pageTypes, ...postTypes] as const;
export const taxonomies = [
  { name: 'category', hierarchical: true, contentTypes: ['post'] },
  { name: 'tag', hierarchical: false, contentTypes: ['post'] },
] as const satisfies readonly TaxonomyDefinition[];

const fieldSchemas: Record<ContentField['type'], z.ZodType> = {
  text: z.string().trim(),
  textarea: z.string(),
  slug: z.string().regex(slugPattern),
  number: z.number(),
  boolean: z.boolean(),
};

export const blockSchema = z.object({
  type: z.string().min(1),
  version: z.number().int().positive(),
  props: z.record(z.string(), z.unknown()),
});

export function schemaForType(definition: ContentTypeDefinition) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of definition.fields) {
    const schema = definition.name === 'post' && field.name === 'imageMediaId'
      ? z.number().int().positive().max(MAX_DB_INTEGER)
      : fieldSchemas[field.type];
    shape[field.name] = field.required ? schema : schema.optional();
  }
  return z.object(shape).strict();
}

export function createEntrySeedSchema(types: readonly ContentTypeDefinition[], locales: readonly string[]) {
  const schemas = Object.fromEntries(types.map((definition) => [definition.name, schemaForType(definition)]));
  return z.object({
    type: z.string().refine((type) => Object.hasOwn(schemas, type), 'Неизвестный тип записи.'),
    locale: z.string().refine((locale) => locales.includes(locale), 'Неизвестный язык.'),
    translationGroup: z.string().uuid(),
    slug: z.string().regex(slugPattern),
    status: z.enum(['draft', 'published']),
    title: z.string().min(1),
    data: z.record(z.string(), z.unknown()),
    blocks: z.array(blockSchema),
  }).superRefine((entry, context) => {
    const schema = Object.hasOwn(schemas, entry.type) ? schemas[entry.type] : undefined;
    const result = schema?.safeParse(entry.data);
    if (result && !result.success) {
      context.addIssue({ code: 'custom', path: ['data'], message: result.error.message });
    }
  });
}
