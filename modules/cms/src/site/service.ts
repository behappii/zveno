import { z } from 'zod';
import { ApiError, type SettingsServices } from '../../../../packages/module-kit/src/index.ts';
import { safeUrl } from '../../../../packages/theme-kit/src/index.ts';
import { publicPath } from '../paths.ts';
import { scalar, siteKeys, type SiteValues, type SiteSettings } from './types.ts';
const text = (max: number) => z.string().trim().max(max);
const target = z.discriminatedUnion('kind', [z.object({ kind: z.literal('entry'), entryId: z.number().int().positive().max(2147483647) }).strict(), z.object({ kind: z.literal('url'), href: z.string().max(2048).refine((v) => v === v.trim() && safeUrl(v, '') !== '') }).strict()]);
const item = z.object({ id: text(100).min(1), label: text(200).min(1), target }).strict();
const menu = z.array(item).max(50).refine((items) => new Set(items.map((v) => v.id)).size === items.length);
const schema = z.object({ values: z.object({ 'site.name': text(200), 'site.tagline': text(500), 'site.description': text(2000), 'site.contactEmail': text(320).refine((v) => !v || z.email().safeParse(v).success) }).strict(), menus: z.object({ header: menu, footer: menu }).strict() }).strict();
type Reader = { findById(id: number): Promise<{ id: number; locale: string } | null>; findPublishedById(id: number): Promise<{ id: number; locale: string; type: string; slug: string } | null> };
export function createSiteService(deps: { settings: SettingsServices; entries: Reader; locales: readonly string[]; defaultLocale: string }) {
  const localeCheck = (locale: string) => { if (!deps.locales.includes(locale)) throw new ApiError(404, 'not_found', 'Язык не найден'); };
  const get = async (locale: string): Promise<SiteSettings> => {
    localeCheck(locale);
    const stored = await deps.settings.getMany([...siteKeys, 'cms.menu.header', 'cms.menu.footer'], locale);
    const readMenu = (key: string) => Array.isArray(stored[key]) ? (stored[key] as unknown[]).flatMap((v) => { const parsed = item.safeParse(v); return parsed.success ? [parsed.data] : []; }).slice(0, 50) : [];
    return { values: Object.fromEntries(siteKeys.map((key) => [key, scalar(stored[key])])) as SiteValues, menus: { header: readMenu('cms.menu.header'), footer: readMenu('cms.menu.footer') } };
  };
  return {
    get,
    async set(locale: string, input: unknown) {
      localeCheck(locale);
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new ApiError(422, 'validation_failed', 'Проверьте настройки', Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join('.'), issue.message])));
      const data = parsed.data;
      for (const entry of [...data.menus.header, ...data.menus.footer]) {
        if (entry.target.kind !== 'entry') continue;
        const row = await deps.entries.findById(entry.target.entryId);
        if (!row || row.locale !== locale) throw new ApiError(422, 'validation_failed', 'Запись недоступна', { menus: 'Выберите запись текущего языка' });
      }
      await deps.settings.setMany({ ...data.values, 'cms.menu.header': data.menus.header, 'cms.menu.footer': data.menus.footer }, locale);
      return data;
    },
    async resolve(locale: string) {
      const data = await get(locale);
      const resolve = async (items: typeof data.menus.header) => {
        const result: { label: string; href: string }[] = [];
        for (const item of items) {
          if (item.target.kind === 'url') { const href = safeUrl(item.target.href, ''); if (href) result.push({ label: item.label, href }); }
          else { const row = await deps.entries.findPublishedById(item.target.entryId); if (row?.locale === locale) result.push({ label: item.label, href: publicPath(row, deps.defaultLocale) }); }
        }
        return result;
      };
      return { values: data.values, menus: { header: await resolve(data.menus.header), footer: await resolve(data.menus.footer) } };
    },
  };
}
