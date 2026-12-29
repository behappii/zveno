import { copyFile, lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AssetSource = { source: string; name: string };

// The Default build also copies styles and fonts from outside its own package.
// Watch the same declarations, including resources used only by some templates.
export async function themeAssets(): Promise<AssetSource[]> {
  const packageDir = fileURLToPath(new URL('.', import.meta.resolve('@zveno/theme-default/theme.json')));
  const { zveno } = JSON.parse(await readFile(resolve(packageDir, 'package.json'), 'utf8')) as {
    zveno?: { extraAssets?: Record<string, string>; templateAssets?: Record<string, Record<string, string>> };
  };
  const assets = [{ source: resolve(packageDir, 'assets'), name: '' }];
  for (const group of [zveno?.extraAssets, ...Object.values(zveno?.templateAssets ?? {})]) {
    for (const [name, path] of Object.entries(group ?? {})) {
      let source;
      try { source = path.startsWith('@zveno/') ? fileURLToPath(import.meta.resolve(path)) : resolve(path); }
      catch { continue; } // A module providing an optional template is absent.
      assets.push({ source, name });
    }
  }
  return assets;
}

function relativeFile(root: string, file: string) {
  const path = relative(root, file);
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) return path;
}

// Replace only files already selected by the build. A change to the inventory
// falls back to the full theme builder, which handles additions and removals.
export async function copyDevAsset(assetSources: AssetSource[], path: string, theme: string) {
  const root = resolve(theme, 'assets');
  for (const { source, name } of assetSources) {
    const local = relativeFile(source, path);
    if (local === undefined) continue;
    const dest = resolve(root, name, local);
    if (relativeFile(root, dest) === undefined) return false;
    try {
      if (!(await lstat(path)).isFile() || !(await lstat(dest)).isFile()
        || await realpath(dest) !== dest || await realpath(path) !== path) return false;
      await copyFile(path, dest);
    } catch { return false; }
    return true;
  }
  return false;
}
