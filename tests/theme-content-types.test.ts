import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { createCmsModule } from '../modules/cms/src/index.ts';
import { themeViteConfig } from '../packages/theme-kit/src/build.ts';
import type { TemplateProps, ThemeRenderer } from '../packages/theme-kit/src/index.ts';

for (const name of ['default', 'plain']) {
  test(`${name} renders additional types with home or about slugs as ordinary content`, async (t) => {
    const outDir = await mkdtemp(join(tmpdir(), `zveno-theme-${name}-`));
    t.after(() => rm(outDir, { recursive: true, force: true }));
    await build({ ...themeViteConfig({
      packageDir: `packages/theme-${name}`, outDir, modules: [createCmsModule()],
      templates: ['cms/page'], blocks: ['hero'],
    }), logLevel: 'silent' });
    const { render } = await import(pathToFileURL(join(outDir, 'server/index.js')).href) as { render: ThemeRenderer };

    async function renderEntry(type: string, slug: string) {
      const props: TemplateProps = {
        entry: {
          id: 1, type, slug, locale: 'ru', translationGroup: 'g', title: 'Entry title', status: 'published', data: {},
          blocks: [{ type: 'hero', version: 1, props: { title: 'Hero block title' } }],
        },
        site: { name: 'Example', locales: ['ru'], defaultLocale: 'ru' },
        settings: {}, locale: 'ru', assetBase: '/assets', blockVersions: { hero: 1 },
      };
      const { body } = await render('cms/page', props);
      assert.match(body, /Hero block title/);
      return {
        title: /<h1(?:\s[^>]*)?>Entry title<\/h1>/.test(body),
        aboutPage: /\babout-page\b/.test(body),
        aboutHeading: /\babout-heading\b/.test(body),
      };
    }

    const ordinary = { title: true, aboutPage: false, aboutHeading: false };
    assert.deepEqual({ home: await renderEntry('product', 'home'), about: await renderEntry('product', 'about') }, {
      home: ordinary, about: ordinary,
    });
    assert.deepEqual(await renderEntry('page', 'home'), { ...ordinary, title: name === 'plain' });
    assert.deepEqual(await renderEntry('page', 'about'), name === 'default'
      ? { title: true, aboutPage: true, aboutHeading: true } : ordinary);
  });
}
