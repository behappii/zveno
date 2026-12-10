import { z } from 'zod';
import { ApiError, type MediaServices } from '../../../module-kit/src/index.ts';
import { isHexColor } from '../../../theme-kit/src/manifest.ts';
import type { ThemeManifest, ThemeSettingsValues } from '../../../theme-kit/src/index.ts';

const logoSchema = z.union([
  z.null(), z.object({ kind: z.literal('media'), id: z.number().int().positive().max(2_147_483_647) }).strict(),
  z.object({ kind: z.literal('svg'), key: z.string().max(512), width: z.number().int().min(1).max(4096), height: z.number().int().min(1).max(4096) }).strict(),
]);
export type LogoValue = z.infer<typeof logoSchema>;
export type StoredThemeSettings = Record<string, string | LogoValue>;
export function svgBelongs(name: string, key: string) {
  return new RegExp(`^theme-logos/${name}/[a-z0-9-]+\\.svg$`).test(key);
}
export async function validateThemeSettings(manifest: ThemeManifest, input: unknown, deps: { mediaExists(id: number): Promise<boolean>; svgBelongs(name: string, key: string): boolean }): Promise<StoredThemeSettings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'validation_failed', 'Проверьте настройки темы', { values: 'Ожидается объект настроек' });
  const fields: Record<string, string> = {};
  const result: StoredThemeSettings = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(manifest.settings, key)) { fields[key] = 'Неизвестная настройка'; continue; }
    const field = manifest.settings[key];
    if (field.type === 'color') {
      if (!isHexColor(value)) fields[key] = 'Введите цвет в формате #RRGGBB';
      else result[key] = value.toUpperCase();
    } else {
      const logo = logoSchema.safeParse(value);
      if (!logo.success) { fields[key] = 'Неверный логотип'; continue; }
      if (logo.data?.kind === 'media' && !await deps.mediaExists(logo.data.id)) { fields[key] = 'Файл не найден'; continue; }
      if (logo.data?.kind === 'svg' && !deps.svgBelongs(manifest.name, logo.data.key)) { fields[key] = 'Логотип принадлежит другой теме'; continue; }
      result[key] = logo.data;
    }
  }
  if (Object.keys(fields).length) throw new ApiError(400, 'validation_failed', 'Проверьте настройки темы', fields);
  return result;
}
export async function resolveThemeSettings(manifest: ThemeManifest, stored: unknown, deps: { assetBase: string; siteName: string; media: MediaServices; svgUrl(key: string): string }): Promise<ThemeSettingsValues> {
  const values = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
  const result: ThemeSettingsValues = {};
  for (const [key, field] of Object.entries(manifest.settings)) {
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    if (field.type === 'color') result[key] = isHexColor(value) ? value.toUpperCase() : field.default;
    else {
      result[key] = { ...field.default, src: `${deps.assetBase}/${field.default.src}`, alt: deps.siteName };
      const logo = logoSchema.safeParse(value);
      if (!logo.success || !logo.data) continue;
      if (logo.data.kind === 'svg' && svgBelongs(manifest.name, logo.data.key)) {
        result[key] = { src: deps.svgUrl(logo.data.key), width: logo.data.width, height: logo.data.height, alt: deps.siteName };
      } else if (logo.data.kind === 'media') {
        try {
          const file = (await deps.media.resolve([logo.data.id])).get(logo.data.id);
          if (file) result[key] = { src: file.url, width: file.width, height: file.height, alt: deps.siteName };
        } catch { /* Недоступный файл не мешает отрисовать логотип по умолчанию. */ }
      }
    }
  }
  return result;
}
