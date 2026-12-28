import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleDefinition } from '@zveno/module-kit';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import defaultTheme from '../packages/theme-default/theme.json' with { type: 'json' };
import plainTheme from '../packages/theme-plain/theme.json' with { type: 'json' };
import { themeViteConfig, type BuildModule } from '../packages/theme-kit/src/build.ts';
import type { TemplateProps } from '../packages/theme-kit/src/index.ts';

function registry(modules: BuildModule[], blocks: string[]) {
  const config = themeViteConfig({ packageDir: '/example', outDir: '/output', modules, blocks });
  const plugin = config.plugins?.[0] as { load(id: string): string };
  return plugin.load('\0virtual:zveno-registry');
}

const news = {
  name: 'news', version: '1.0.0', blocks: { lead: '/Lead.svelte' }, blockAliases: { hero: 'lead' },
};

test('a short block name belongs to its declaring module, even with a CMS builder block of the same name', () => {
  const modules = [
    { name: 'cms', blocks: { hero: '/Other.svelte' }, builder: { blocks: [{ name: 'hero' }] } },
    { ...news, builder: { blocks: [{ name: 'lead' }] } },
  ];
  for (const order of [modules, [...modules].reverse()]) {
    const source = registry(order, ['hero']);
    const lead = source.match(/import (\w+) from "\/Lead.svelte"/)?.[1];
    assert.ok(lead);
    assert.ok(source.includes(`blockComponents = { ["hero"]: ${lead} }`));
    assert.ok(source.includes(`["news/lead"]: ${lead}`));
    assert.ok(source.includes('["cms/hero"]'));
  }
});

test('qualified selection includes declared aliases and keeps unrelated legacy names private', () => {
  const other = { name: 'other', blocks: { lead: '/Other.svelte' } };
  const source = registry([news, other], ['other/lead', 'news/lead']);
  assert.match(source, /\["news\/lead"\]: (\w+).*\["hero"\]: \1/);
  assert.match(source, /\["other\/lead"\]/);
  assert.doesNotMatch(source, /\["lead"\]/);
  assert.doesNotMatch(registry([news], ['lead']), /Lead.svelte/);
  assert.throws(() => registry([news, { name: 'legacy', blocks: { hero: '/Hero.svelte' } }], ['hero']), /hero/);
});

test('a legacy short key cannot take another module’s qualified identifier', () => {
  const legacy = { name: 'legacy', blocks: { 'news/lead': '/Other.svelte' } };
  const source = registry([news, legacy], ['news/lead']);
  assert.doesNotMatch(source, /Other.svelte/);
  assert.match(source, /\["news\/lead"\]: (\w+).*\["hero"\]: \1/);
});

test('registration and direct theme builds reject ambiguous aliases and invalid local targets', () => {
  function rejects(modules: ModuleDefinition[], error: RegExp) {
    assert.throws(() => new ModuleRegistry(modules), error);
    assert.throws(() => registry(modules, []), error);
  }
  rejects([news, { ...news, name: 'shop' }], /hero.*news\/lead.*shop\/lead/);
  const invalid: Record<string, string>[] = [
    { 'shop/hero': 'lead' }, { hero: 'shop/lead' }, { hero: 'missing' }, { hero: 'constructor' },
  ];
  for (const blockAliases of invalid) {
    rejects([{ ...news, blockAliases }], /alias.*news/i);
  }
});

for (const { name, version } of [defaultTheme, plainTheme]) {
  test(`${name} renders both CMS key formats with the same overrides, versions and fallback`, async () => {
    const theme = await loadTheme(name, version, 'dist/themes');
    const cms = createCmsModule();
    const props = cms.templateSamples.page({ locale: 'en', archiveMode: 'paged' });
    assert.ok('entry' in props && props.entry);
    for (const prefix of ['', 'cms/']) {
      const blocks = [
        { type: prefix + 'hero', version: 1, props: { title: 'Visible hero' } },
        { type: prefix + 'image', version: 2, props: { placeholder: 'Visible image' } },
        { type: prefix + 'image', version: 42, props: { placeholder: 'Future data' } },
      ];
      const original = structuredClone(blocks);
      const page: TemplateProps = {
        ...props, entry: { ...props.entry, slug: 'home', title: 'Ordinary heading', blocks },
        site: { name: 'Site', locales: ['en'], defaultLocale: 'en' },
        locale: 'en', assetBase: theme.assetBase,
      };
      const { body } = await theme.render('cms/page', page);
      assert.match(body, /Visible hero/);
      if (name === 'plain') assert.match(body, /class="plain-hero"/);
      else assert.doesNotMatch(body, /<h1[^>]*>Ordinary heading/);
      assert.match(body, /Visible image/);
      assert.doesNotMatch(body, /Future data/);
      assert.equal(body.split(`data-block-type="${prefix}image"`).length - 1, 1);
      assert.deepEqual(blocks, original);
    }
  });
}
