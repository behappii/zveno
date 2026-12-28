import { lstat, realpath } from 'node:fs/promises';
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

async function assertSeparateBuildPaths(outputs: string[], installedPaths: string[], label = 'installed themes') {
  const installed = await Promise.all(installedPaths.map(async (path) => ({ path, canonical: await canonicalPath(path) })));
  for (const output of outputs) {
    const canonical = await canonicalPath(output);
    const conflict = installed.find((place) => overlaps(output, place.path) || overlaps(canonical, place.canonical));
    if (conflict) throw new Error(`Build output ${output} overlaps ${label} at ${conflict.path}.`);
  }
}

export async function assertBuildOutputs(
  outputs: string[], themes = [resolve('themes'), resolve(process.env.THEMES_DIR || 'themes')],
) {
  await assertSeparateBuildPaths(outputs, themes);
  if (process.env.BUILTIN_THEME_DIR) {
    await assertSeparateBuildPaths(outputs, [resolve(process.env.BUILTIN_THEME_DIR)], 'the configured built-in theme');
  }
  if (!process.env.STORAGE || process.env.STORAGE === 'disk') {
    await assertSeparateBuildPaths(outputs, [resolve(process.env.UPLOADS_DIR || 'uploads')], 'media storage');
  }
}
