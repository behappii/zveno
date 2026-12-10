export type ThemeView = { name: string; version: string; label: string; description: string; accent: string | null; installedAt: string; active: boolean; error: string | null };
export function themeMeta(theme: Pick<ThemeView, 'version' | 'description'>): string {
  return `Версия ${theme.version} · ${theme.description}`;
}

export type LogoSetting = null | { kind: 'media'; id: number } | { kind: 'svg'; key: string; width: number; height: number };
export type ResolvedLogo = { src: string; width: number; height: number; alt: string };
export type ThemeSettingField =
  | { type: 'color'; label: string; default: string; presets: Array<{ value: string; label: string }>; contrastWith: string[] }
  | { type: 'logo'; label: string; default: { src: string; width: number; height: number } };
export type ThemeSettingsResponse = {
  fields: Record<string, ThemeSettingField>;
  values: Record<string, string | LogoSetting>;
  resolved: Record<string, string | ResolvedLogo>;
};
