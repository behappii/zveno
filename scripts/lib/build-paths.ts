import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

async function canonicalPath(path: string): Promise<string> {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return join(await canonicalPath(dirname(path)), basename(path));
  }
  return realpath(path);
}

function containsPath(directory: string, path: string) {
  const fromDirectory = relative(directory, path);
  return !isAbsolute(fromDirectory) && fromDirectory !== '..' && !fromDirectory.startsWith('..' + sep);
}

function overlaps(first: string, second: string) {
  return containsPath(first, second) || containsPath(second, first);
}

async function assertSeparateBuildPaths(outputs: readonly string[], paths: readonly string[], label: string) {
  if (!outputs.length || !paths.length) return;
  const protectedPaths = await Promise.all(paths.map(async (path) => {
    const absolute = resolve(path);
    return { absolute, canonical: await canonicalPath(absolute) };
  }));
  for (const output of outputs) {
    const absolute = resolve(output);
    const canonical = await canonicalPath(absolute);
    const conflict = protectedPaths.find(place =>
      [absolute, canonical].some(path => overlaps(path, place.absolute) || overlaps(path, place.canonical)));
    if (conflict) throw new Error(`Build output ${absolute} overlaps ${label} at ${conflict.absolute}.`);
  }
}

export async function assertLinkedSources(outputs: readonly string[], roots: readonly string[]): Promise<void> {
  if (!roots.length) return;
  await assertSeparateBuildPaths(outputs, roots, 'linked module source');
  for (const output of outputs) {
    const info = await stat(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    // A linked inode can be inside a source directory even when the paths are disjoint.
    if (info?.isFile() && info.nlink > 1) throw new Error(`Build output ${resolve(output)} is a hard-linked file.`);
  }
}

export async function assertBuildOutputs(
  outputs: string[], themes = [resolve('themes'), resolve(process.env.THEMES_DIR || 'themes')],
) {
  await assertSeparateBuildPaths(outputs, themes, 'installed themes');
  if (process.env.BUILTIN_THEME_DIR) {
    await assertSeparateBuildPaths(outputs, [resolve(process.env.BUILTIN_THEME_DIR)], 'the configured built-in theme');
  }
  if (!process.env.STORAGE || process.env.STORAGE === 'disk') {
    await assertSeparateBuildPaths(outputs, [resolve(process.env.UPLOADS_DIR || 'uploads')], 'media storage');
  }
}
