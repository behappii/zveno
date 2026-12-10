import { cp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { build } from 'vite';
import { themeViteConfig } from '../packages/theme-kit/src/build.ts';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';
import { siteConfig } from '../site.config.ts';
import { zip } from './lib/zip.ts';

export function parseThemeBuildArgs(args: readonly string[], installByDefault = false) {
  let directory: string | undefined;
  let install = installByDefault && args.length === 0;
  for (const arg of args) {
    if (arg === '--install' && !install) install = true;
    else if (arg && !arg.startsWith('-') && directory === undefined) directory = arg;
    else throw new Error('Usage: cms theme build [<theme-dir>] [--install]');
  }
  return { directory: directory ?? 'packages/theme-default', install };
}

export async function buildTheme({ directory, install }: { directory: string; install: boolean }, installRoot = 'themes') {
  const packageDir = resolve(directory);
  const manifest = themeManifestSchema.parse(JSON.parse(await readFile(join(packageDir, 'theme.json'), 'utf8')));
  const output = resolve('dist/themes', manifest.name, manifest.version);
  await mkdir(output, { recursive: true });
  await build(themeViteConfig({ packageDir, outDir: output, modules: siteConfig.modules, blocks: manifest.blocks }));
  const assets = join(output, 'assets');
  await rm(assets, { recursive: true, force: true });
  await cp(join(packageDir, 'assets'), assets, { recursive: true });
  const info = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'));
  for (const [name, source] of Object.entries(info.zveno?.extraAssets ?? {})) {
    await cp(resolve(String(source)), join(assets, name), { recursive: true });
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
  const archive = resolve('dist', `${manifest.name}-${manifest.version}.zip`);
  await writeFile(archive, zip(files));
  if (install) {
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
}

if (import.meta.main) {
  await buildTheme(parseThemeBuildArgs(process.argv.slice(2), true));
}
