import { cp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'vite';
import { adminViteConfig } from '../../packages/admin/src/build/config.ts';
import type { AdminBuildModule } from '../../packages/admin/src/build/registry-source.ts';
import { moduleTemplates, themeViteConfig, type BuildModule } from '../../packages/theme-kit/src/build.ts';
import { themeManifestSchema } from '../../packages/theme-kit/src/manifest.ts';
import { sourceNotice } from '../../packages/theme-kit/src/source-notice.ts';
import { zip } from './zip.ts';

type ThemeBuildOptions = {
  directory: string;
  modules: readonly BuildModule[];
  outDir: string;
  installRoot?: string;
};

export async function buildSiteTheme({ directory, modules, outDir, installRoot }: ThemeBuildOptions) {
  const packageDir = resolve(directory);
  const sourceManifest = themeManifestSchema.parse(JSON.parse(await readFile(join(packageDir, 'theme.json'), 'utf8')));
  const registered = moduleTemplates(modules);
  const templates = sourceManifest.templates.filter((name) => registered.has(name));
  if (registered.has('builder/page') && !templates.includes('builder/page')) templates.push('builder/page');
  const manifest = themeManifestSchema.parse({ ...sourceManifest, templates });
  const output = resolve(outDir, 'themes', manifest.name, manifest.version);
  await mkdir(output, { recursive: true });
  await build(themeViteConfig({ packageDir, outDir: output, modules, blocks: manifest.blocks, templates }));
  const assets = join(output, 'assets');
  await rm(assets, { recursive: true, force: true });
  await cp(join(packageDir, 'assets'), assets, { recursive: true });
  const { zveno } = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8')) as {
    zveno?: {
      extraAssets?: Record<string, string>;
      templateAssets?: Record<string, Record<string, string>>;
    };
  };
  const assetSources = { ...zveno?.extraAssets };
  for (const template of manifest.templates) {
    Object.assign(assetSources, zveno?.templateAssets?.[template]);
  }
  for (const [name, source] of Object.entries(assetSources)) {
    await cp(resolve(source), join(assets, name), { recursive: true });
  }
  await writeFile(join(output, 'theme.json'), JSON.stringify(manifest, null, 2) + '\n');
  const files: Array<{ name: string; data: Buffer }> = [];
  async function collect(dir: string, prefix = '') {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const name = prefix + item.name;
      if (item.isDirectory()) await collect(join(dir, item.name), name + '/');
      else files.push({ name, data: await readFile(join(dir, item.name)) });
    }
  }
  await collect(output);
  const archive = resolve(outDir, `${manifest.name}-${manifest.version}.zip`);
  await writeFile(archive, zip(files));
  if (installRoot !== undefined) {
    const target = resolve(installRoot, manifest.name, manifest.version);
    const installed = await realpath(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (installed !== await realpath(output)) {
      await rm(target, { recursive: true, force: true });
      await cp(output, target, { recursive: true });
    }
  }
  console.log(`Built theme ${manifest.name}@${manifest.version}: ${archive}`);
  return { manifest, output, archive };
}

type AdminBuildOptions = { modules: readonly AdminBuildModule[]; outDir: string; watch?: boolean };

export async function buildSiteAdmin({ modules, outDir, watch = false }: AdminBuildOptions) {
  const config = adminViteConfig({ modules, outDir });
  await build({ ...config, build: { ...config.build, watch: watch ? {} : undefined } });
  if (watch) return;

  const html = await readFile(resolve(outDir, 'index.html'), 'utf8');
  if (/<script(?![^>]*\bsrc=)/.test(html) || /\sstyle=/.test(html)) {
    throw new Error('Admin index.html must not contain inline scripts or styles (CSP)');
  }
  const assets = await readdir(resolve(outDir, 'assets'));
  for (const name of assets.filter((asset) => asset.endsWith('.js'))) {
    const js = await readFile(resolve(outDir, 'assets', name), 'utf8');
    if (!js.includes(sourceNotice)) throw new Error(name + ' is missing the Zveno source notice');
  }
  for (const name of assets.filter((asset) => asset.endsWith('.css'))) {
    const css = await readFile(resolve(outDir, 'assets', name), 'utf8');
    if (css.includes('fonts.googleapis.com')) throw new Error(`${name} still loads fonts from Google`);
    if (css.includes('data:')) throw new Error(`${name} contains data: URLs blocked by CSP`);
  }
  if (!assets.some((asset) => asset.endsWith('.woff2'))) {
    throw new Error('Admin build has no local Onest font files');
  }
  console.log(`Built admin: ${resolve(outDir)} (${assets.length} assets)`);
}
