import type { SiteValues } from '@zveno/module-kit';

export { siteKeys, siteSettingText as scalar, type SiteValues } from '@zveno/module-kit';
export type MenuItem = { id: string; label: string; target: { kind: 'entry'; entryId: number } | { kind: 'url'; href: string } };
export type SiteMenus = { header: MenuItem[]; footer: MenuItem[] };
export type SiteSettings = { values: SiteValues; menus: SiteMenus };
