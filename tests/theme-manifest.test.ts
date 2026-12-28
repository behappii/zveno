import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { themeManifestSchema, isHexColor } from '../packages/theme-kit/src/manifest.ts';

const manifest = JSON.parse(await readFile('packages/theme-default/theme.json', 'utf8'));
const color = { type: 'color', label: 'Акцент', default: '#2F5BEA', presets: [{ value: '#2F5BEA', label: 'Синий' }], contrastWith: ['#FFFFFF'] };
const parseSettings = (settings: unknown) => themeManifestSchema.safeParse({ ...manifest, label: 'Default', description: 'Базовая тема', settings }).success;

test('accepts the default theme manifest', () => {
  assert.equal(themeManifestSchema.safeParse(manifest).success, true);
});
test('rejects a color that is not #RRGGBB', () => {
  for (const value of ['red', '#2f5bea0', '#2F5BEA ']) {
    assert.equal(parseSettings({ accent: { ...color, default: value } }), false);
  }
});
test('rejects a logo default outside assets', () => {
  for (const src of ['../x.svg', '/x.svg', 'a/../x.svg']) {
    assert.equal(parseSettings({ logo: { type: 'logo', label: 'Логотип', default: { src, width: 100, height: 40 } } }), false);
  }
});
test('rejects unknown field types and setting keys', () => {
  assert.equal(parseSettings({ accent: { type: 'font' } }), false);
  assert.equal(parseSettings({ 'Bad-Key': color }), false);
  assert.equal(parseSettings({ accent: { ...color, extra: true } }), false);
});
test('requires label and description', () => {
  for (const key of ['label', 'description']) {
    for (const value of [undefined, '', 'x'.repeat(201)]) {
      assert.equal(themeManifestSchema.safeParse({ ...manifest, [key]: value }).success, false);
    }
  }
});
test('recognizes only six-digit hex colors', () => {
  assert.equal(isHexColor('#2F5BEA'), true);
  assert.equal(isHexColor('#2f5bea'), true);
  for (const value of ['#2F5BEA ', '2F5BEA', null, 123]) assert.equal(isHexColor(value), false);
});

test('archive pagination requires an explicit, supported theme mode', () => {
  const { archiveMode: _mode, ...old } = manifest;
  assert.equal(themeManifestSchema.parse(old).archiveMode, undefined);
  for (const archiveMode of ['full', 'paged']) {
    assert.equal(themeManifestSchema.parse({ ...old, archiveMode }).archiveMode, archiveMode);
  }
  assert.equal(themeManifestSchema.safeParse({ ...old, archiveMode: 'future' }).success, false);
});
