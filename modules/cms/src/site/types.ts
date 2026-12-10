export type MenuItem = { id: string; label: string; target: { kind: 'entry'; entryId: number } | { kind: 'url'; href: string } };
export type SiteValues = { 'site.name': string; 'site.tagline': string; 'site.description': string; 'site.contactEmail': string };
export type SiteMenus = { header: MenuItem[]; footer: MenuItem[] };
export type SiteSettings = { values: SiteValues; menus: SiteMenus };
export const siteKeys = ['site.name', 'site.tagline', 'site.description', 'site.contactEmail'] as const;
export function scalar(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') return value.value;
  return '';
}
