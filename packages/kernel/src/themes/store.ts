import type { ThemeManifest } from '../../../theme-kit/src/index.ts';

export type ThemeRecord = { name: string; version: string; manifest: ThemeManifest; installedAt: Date };
export const themeSettingsPrefix = 'theme.settings.';
export interface ThemeStore {
  list(): Promise<ThemeRecord[]>;
  listThemeSettings(): Promise<Map<string, unknown>>;
  get(name: string): Promise<ThemeRecord | null>;
  upsert(record: ThemeRecord): Promise<void>;
  remove(name: string): Promise<void>;
  getSetting(key: string): Promise<unknown | null>;
  setSetting(key: string, value: unknown, mediaIds?: readonly number[]): Promise<void>;
  forTransaction?(transaction: unknown): ThemeStore;
  deleteSetting(key: string): Promise<void>;
}

export class MemoryThemeStore implements ThemeStore {
  private readonly records = new Map<string, ThemeRecord>();
  private readonly values = new Map<string, unknown>();
  async list() {
    return structuredClone([...this.records.values()].sort((a, b) => a.name.localeCompare(b.name)));
  }
  async listThemeSettings() {
    const saved = new Map<string, unknown>();
    for (const [key, value] of this.values) {
      if (key.startsWith(themeSettingsPrefix)) saved.set(key.slice(themeSettingsPrefix.length), structuredClone(value));
    }
    return saved;
  }
  async get(name: string) { return structuredClone(this.records.get(name) ?? null); }
  async upsert(record: ThemeRecord) { this.records.set(record.name, structuredClone(record)); }
  async remove(name: string) { this.records.delete(name); }
  async getSetting(key: string) { return structuredClone(this.values.get(key) ?? null); }
  async setSetting(key: string, value: unknown) { this.values.set(key, structuredClone(value)); }
  async deleteSetting(key: string) { this.values.delete(key); }
}
