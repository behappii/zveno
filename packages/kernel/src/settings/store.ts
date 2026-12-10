export interface SettingsStore {
  getMany(keys: readonly string[], locale: string): Promise<Record<string, unknown>>;
  setMany(values: Record<string, unknown>, locale: string): Promise<void>;
}
export class MemorySettingsStore implements SettingsStore {
  private readonly rows = new Map<string, Record<string, unknown>>();
  async getMany(keys: readonly string[], locale: string) {
    const values = this.rows.get(locale) ?? {};
    return Object.fromEntries(keys.filter((key) => Object.hasOwn(values, key)).map((key) => [key, structuredClone(values[key])]));
  }
  async setMany(values: Record<string, unknown>, locale: string) {
    this.rows.set(locale, { ...this.rows.get(locale), ...structuredClone(values) });
  }
}
