import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';
import { validateThemeSettings, resolveThemeSettings } from '../packages/kernel/src/themes/settings.ts';
const manifest = themeManifestSchema.parse(JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8')));
const validation = { mediaExists: async (id: number) => id === 1, svgBelongs: (name: string, key: string) => key.startsWith(`theme-logos/${name}/`) };
const deps = { assetBase: '/theme/assets', siteName: 'Site', media: { exists: async () => new Set<number>(), resolve: async () => new Map() }, svgUrl: (key: string) => '/media/' + key };
test('defaults and stale settings resolve safely after upgrades', async () => {
  for (const stored of [null, { accent: 'red', logo: '#FFFFFF', removed: true }]) {
    const resolved = await resolveThemeSettings(manifest, stored, deps);
    assert.equal(resolved.accent, '#2F5BEA');
    assert.deepEqual(resolved.logo, { src: '/theme/assets/zveno-logo.svg', width: 136, height: 48, alt: 'Site' });
    assert.ok(!('removed' in resolved));
  }
});
test('custom colors are accepted and uppercased', async () => {
  assert.deepEqual(await validateThemeSettings(manifest, { accent: '#e8552f', logo: null }, validation), { accent: '#E8552F', logo: null });
});
test('invalid colors, unknown keys, missing media and foreign SVG keys are field errors', async () => {
  for (const values of [{ accent: 'red' }, { unknown: '#FFFFFF' }, { logo: { kind: 'media', id: 99 } }, { logo: { kind: 'svg', key: 'theme-logos/other/file.svg', width: 1, height: 1 } }]) {
    await assert.rejects(() => validateThemeSettings(manifest, values, validation), (e: unknown) => !!(e as { fields: unknown }).fields);
  }
});
