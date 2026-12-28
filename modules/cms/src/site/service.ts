import { z } from 'zod';
import { ApiError, type SettingsServices } from '@zveno/module-kit';
import { safeUrl } from '@zveno/theme-kit';
import { publicPath, type EntryRoutes } from '../paths.ts';
import { scalar, siteKeys, type MenuItem, type SiteMenus, type SiteValues, type SiteSettings } from './types.ts';
const text = (max: number) => z.string().trim().max(max);
const target = z.discriminatedUnion('kind', [z.object({ kind: z.literal('entry'), entryId: z.number().int().positive().max(2147483647) }).strict(), z.object({ kind: z.literal('url'), href: z.string().max(2048).refine((v) => v === v.trim() && safeUrl(v, '') !== '') }).strict()]);
const item = z.object({ id: text(100).min(1), label: text(200).min(1), target }).strict();
const menu = z.array(item).max(50).refine((items) => new Set(items.map((v) => v.id)).size === items.length);
const schema = z.object({ values: z.object({ 'site.name': text(200), 'site.tagline': text(500), 'site.description': text(2000), 'site.contactEmail': text(320).refine((v) => !v || z.email().safeParse(v).success) }).strict(), menus: z.object({ header: menu, footer: menu }).strict() }).strict();
type Reader = {
  findByIds(ids: readonly number[], locale: string): Promise<readonly { id: number }[]>;
  findPublishedByIds(ids: readonly number[], locale: string): Promise<readonly { id: number; locale: string; type: string; slug: string }[]>;
};

function menuEntryIds(menus: SiteMenus): number[] {
  const ids = new Set<number>();
  for (const { target } of [...menus.header, ...menus.footer]) {
    if (target.kind === 'entry') ids.add(target.entryId);
  }
  return [...ids];
}

export type ResolveSite = ReturnType<typeof createSiteService>['resolve'];

export function createSiteService(deps: {
  settings: SettingsServices; entries: Reader; locales: readonly string[]; defaultLocale: string; routes?: EntryRoutes;
}) {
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
      const ids = menuEntryIds(data.menus);
      if (ids.length > 0) {
        const rows = await deps.entries.findByIds(ids, locale);
        const foundIds = new Set(rows.map(({ id }) => id));
        if (ids.some((id) => !foundIds.has(id))) {
          throw new ApiError(422, 'validation_failed', 'Запись недоступна', { menus: 'Выберите запись текущего языка' });
        }
      }
      await deps.settings.setMany({ ...data.values, 'cms.menu.header': data.menus.header, 'cms.menu.footer': data.menus.footer }, locale);
      return data;
    },
    async resolve(locale: string) {
      const data = await get(locale);
      const ids = menuEntryIds(data.menus);
      const rows = ids.length > 0 ? await deps.entries.findPublishedByIds(ids, locale) : [];
      const hrefById = new Map(rows.map((row) => [row.id, publicPath(row, deps.defaultLocale, deps.routes)]));
      const resolveMenu = (items: readonly MenuItem[]) => items.flatMap(({ label, target }) => {
        const href = target.kind === 'url' ? safeUrl(target.href, '') : hrefById.get(target.entryId);
        return href ? [{ label, href }] : [];
      });
      return { values: data.values, menus: { header: resolveMenu(data.menus.header), footer: resolveMenu(data.menus.footer) } };
    },
  };
}
