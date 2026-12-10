import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { extractThemeArchive } from '../packages/kernel/src/themes/archive.ts';

test('default builds into themes and dist with the same files', async () => {
  const source = await readFile('packages/theme-default/theme.json', 'utf8');
  assert.deepEqual(JSON.parse(await readFile('dist/themes/default/1.0.0/theme.json', 'utf8')), JSON.parse(source));
  assert.deepEqual(JSON.parse(await readFile('themes/default/1.0.0/theme.json', 'utf8')), JSON.parse(source));
  const root = await mkdtemp(join(tmpdir(), 'zveno-build-'));
  try {
    const manifest = await extractThemeArchive(await readFile('dist/default-1.0.0.zip'), join(root, 'unpacked'));
    assert.equal(manifest.name, 'default');
    assert.equal(await readFile(join(root, 'unpacked/server/index.js'), 'utf8'), await readFile('dist/themes/default/1.0.0/server/index.js', 'utf8'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('blocks outside the manifest are not bundled in the registry', async () => {
  const { themeViteConfig } = await import('../packages/theme-kit/src/build.ts');
  const config = themeViteConfig({ packageDir: '/tmp/theme', outDir: '/tmp/theme-out', modules: [
    { name: 'example', blocks: { hero: '/tmp/Hero.svelte', cta: '/tmp/Cta.svelte' } },
  ], blocks: ['hero'] });
  const plugin = config.plugins?.[0] as { load(id: string): string };
  const registry = plugin.load('\0virtual:zveno-registry');
  assert.ok(registry.includes('/tmp/Hero.svelte'));
  assert.ok(!registry.includes('/tmp/Cta.svelte'));
});
