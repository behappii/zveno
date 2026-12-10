import { z } from 'zod';
import { MAX_DB_INTEGER } from '../../../../packages/module-kit/src/index.ts';
import { isSafeBlockUrl } from './safe-url.ts';

export { isSafeBlockUrl };

type FieldBase = { name: string; label: string; required?: boolean };

export type ScalarField =
  | (FieldBase & { type: 'text'; maxLength?: number })
  | (FieldBase & { type: 'textarea'; maxLength?: number })
  | (FieldBase & { type: 'url' })
  | (FieldBase & { type: 'boolean' })
  | (FieldBase & { type: 'select'; options: readonly { value: string; label: string }[] })
  | (FieldBase & { type: 'image' })
  | (FieldBase & { type: 'richText' });

export type GroupField = FieldBase & {
  type: 'group';
  fields: readonly ScalarField[];
  min?: number;
  max?: number;
  itemLabel?: string;
};

export type BlockField = ScalarField | GroupField;

const TEXT_MAX = 2000;
const TEXTAREA_MAX = 20000;
const GROUP_MAX = 100;

export const imageValueSchema = z.object({
  mediaId: z.number().int().positive().max(MAX_DB_INTEGER),
  alt: z.string().trim().max(500).optional(),
}).strict();

// До среза 3C rich-text принимается как дерево с корнем doc; строгая схема — в 3C.
const looseRichText = z.object({ type: z.literal('doc') }).passthrough();

function scalarSchema(field: ScalarField, richText: z.ZodType): z.ZodType {
  switch (field.type) {
    case 'text': return z.string().trim().min(field.required ? 1 : 0).max(field.maxLength ?? TEXT_MAX);
    case 'textarea': return z.string().min(field.required ? 1 : 0).max(field.maxLength ?? TEXTAREA_MAX);
    case 'url': return z.string().refine(isSafeBlockUrl, 'Адрес: http, https, адрес сайта или #якорь.');
    case 'boolean': return z.boolean();
    case 'select': return z.enum(field.options.map((option) => option.value) as [string, ...string[]]);
    case 'image': return imageValueSchema;
    case 'richText': return richText;
  }
}

function fieldSchema(field: BlockField, richText: z.ZodType): z.ZodType {
  if (field.type !== 'group') return scalarSchema(field, richText);
  const item = z.object(Object.fromEntries(field.fields.map((inner) => [
    inner.name,
    inner.required ? scalarSchema(inner, richText) : scalarSchema(inner, richText).optional(),
  ]))).strict();
  return z.array(item).min(field.min ?? 0).max(field.max ?? GROUP_MAX);
}

export function propsSchema(fields: readonly BlockField[], richText: z.ZodType = looseRichText): z.ZodType {
  return z.object(Object.fromEntries(fields.map((field) => [
    field.name,
    field.required ? fieldSchema(field, richText) : fieldSchema(field, richText).optional(),
  ]))).strict();
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Ключи записываются как собственные свойства, в том числе __proto__ из JSON.
function setOwn(target: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function normalizeImage(value: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'alt' && typeof inner === 'string' && inner.trim() === '') continue;
    setOwn(result, key, inner);
  }
  return result;
}

function normalizeObject(fields: readonly (ScalarField | GroupField)[], props: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    const field = fields.find((candidate) => candidate.name === key);
    // Неизвестные ключи сохраняются как есть: строгая схема отклонит их.
    if (!field) {
      setOwn(result, key, value);
      continue;
    }
    if (field.type === 'group' && Array.isArray(value)) {
      if (value.length === 0 && !field.required) continue;
      setOwn(result, key, value.map((item) => (isPlainObject(item)
        ? normalizeObject(field.fields, item)
        : item)));
      continue;
    }
    if (field.type === 'image' && isPlainObject(value)) {
      setOwn(result, key, normalizeImage(value));
      continue;
    }
    if (isEmpty(value) && !field.required) continue;
    setOwn(result, key, value);
  }
  return result;
}

// Пустые необязательные значения в props не записываются (спецификация, 2.2).
export function normalizeProps(fields: readonly BlockField[], props: Record<string, unknown>) {
  return normalizeObject(fields, props);
}
