import type { SettingsServices } from '../../../module-kit/src/index.ts';
import type { SettingsStore } from './store.ts';
export function createSettingsService(store: SettingsStore, invalidateHtmlCache?: () => void): SettingsServices {
  return {
    getMany: (keys, locale) => store.getMany(keys, locale),
    async setMany(values, locale) {
      await store.setMany(values, locale);
      invalidateHtmlCache?.();
    },
  };
}
