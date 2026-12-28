import { z } from 'zod';

export const themeNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const themeVersionSchema = z.string().regex(
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9][a-zA-Z0-9.-]*)?$/,
);
const resourceName = z.string().regex(/^[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?$/);

const hexColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/).transform((value) => value.toUpperCase());
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
}
const assetPath = z.string().regex(/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/)
  .refine((value) => !value.split('/').some((part) => part === '.' || part === '..'));
const label = z.string().trim().min(1).max(80);
const colorField = z.object({
  type: z.literal('color'), label, default: hexColor,
  presets: z.array(z.object({ value: hexColor, label }).strict()).min(1).max(12),
  contrastWith: z.array(hexColor).max(4),
}).strict();
const logoField = z.object({
  type: z.literal('logo'), label,
  default: z.object({ src: assetPath, width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) }).strict(),
}).strict();
export const themeSettingFieldSchema = z.discriminatedUnion('type', [colorField, logoField]);
export type ColorField = z.infer<typeof colorField>;
export type LogoField = z.infer<typeof logoField>;
export type ThemeSettingField = z.infer<typeof themeSettingFieldSchema>;

export const themeManifestSchema = z.object({
  name: themeNameSchema,
  version: themeVersionSchema,
  label,
  description: z.string().trim().min(1).max(200),
  archiveMode: z.enum(['full', 'paged']).optional(),
  templates: z.array(resourceName).min(1),
  blocks: z.array(resourceName),
  settings: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,31}$/), themeSettingFieldSchema),
}).strict().superRefine((manifest, context) => {
  for (const key of ['templates', 'blocks'] as const) {
    if (new Set(manifest[key]).size !== manifest[key].length) {
      context.addIssue({ code: 'custom', path: [key], message: `${key} must be unique` });
    }
  }
});
