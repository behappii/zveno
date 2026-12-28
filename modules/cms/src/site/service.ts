import { z } from 'zod';
import {
  ApiError, parseSiteSettings, readSiteValues, requireSiteLocale, siteKeys, siteValuesSchema,
  type SettingsServices, type SiteValues,
} from '@zveno/module-kit';
import { safeUrl } from '@zveno/theme-kit';
import { publicPath, type EntryRoutes } from '../paths.ts';
import type { MenuItem, SiteMenus, SiteSettings } from './types.ts';

const text = (max: number) => z.string().trim().max(max);
const target = z.discriminatedUnion('kind', [z.object({ kind: z.literal('entry'), entryId: z.number().int().positive().max(2147483647) }).strict(), z.object({ kind: z.literal('url'), href: z.string().max(2048).refine((v) => v === v.trim() && safeUrl(v, '') !== '') }).strict()]);
const item = z.object({ id: text(100).min(1), label: text(200).min(1), target }).strict();
const menu = z.array(item).max(50).refine((items) => new Set(items.map((v) => v.id)).size === items.length);
const menusSchema = z.strictObject({ menus: z.strictObject({ header: menu, footer: menu }) });
const siteSchema = z.strictObject({ values: siteValuesSchema(), ...menusSchema.shape });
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
  const get = async (locale: string): Promise<SiteSettings> => {
    requireSiteLocale(locale, deps.locales);
    const stored = await deps.settings.getMany([...siteKeys, 'cms.menu.header', 'cms.menu.footer'], locale);
    const readMenu = (key: string) => Array.isArray(stored[key]) ? (stored[key] as unknown[]).flatMap((v) => { const parsed = item.safeParse(v); return parsed.success ? [parsed.data] : []; }).slice(0, 50) : [];
    return { values: readSiteValues(stored), menus: { header: readMenu('cms.menu.header'), footer: readMenu('cms.menu.footer') } };
  };
  async function save<T extends { menus: SiteMenus; values?: SiteValues }>(
    locale: string, input: unknown, schema: z.ZodType<T>,
  ) {
    requireSiteLocale(locale, deps.locales);
    const data = parseSiteSettings(schema, input);
    const ids = menuEntryIds(data.menus);
    if (ids.length > 0) {
      const rows = await deps.entries.findByIds(ids, locale);
      const foundIds = new Set(rows.map(({ id }) => id));
      if (ids.some((id) => !foundIds.has(id))) {
        throw new ApiError(422, 'validation_failed', 'Запись недоступна', { menus: 'Выберите запись текущего языка' });
      }
    }
    await deps.settings.setMany({
      ...data.values, 'cms.menu.header': data.menus.header, 'cms.menu.footer': data.menus.footer,
    }, locale);
    return data;
  }
  return {
    get,
    set: (locale: string, input: unknown) => save(locale, input, siteSchema),
    setMenus: (locale: string, input: unknown) => save(locale, input, menusSchema),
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
