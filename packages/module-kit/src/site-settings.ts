import { z } from 'zod';

export const siteKeys = ['site.name', 'site.tagline', 'site.description', 'site.contactEmail'] as const;
export type SiteValues = Record<(typeof siteKeys)[number], string>;

export function siteValuesSchema() {
  const text = (max: number) => z.string().trim().max(max);
  return z.strictObject({
    'site.name': text(200),
    'site.tagline': text(500),
    'site.description': text(2000),
    'site.contactEmail': text(320).refine(value => !value || z.email().safeParse(value).success),
  } satisfies Record<keyof SiteValues, z.ZodString>);
}

export function siteSettingText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') return value.value;
  return '';
}

export function readSiteValues(stored: Record<string, unknown>): SiteValues {
  return Object.fromEntries(siteKeys.map(key => [key, siteSettingText(stored[key])])) as SiteValues;
}
