import { siteConfig } from '../site.config.ts';
import { sourceOutput, sourceSite } from './lib/site-source.ts';
import { buildSiteTheme } from './lib/build-site-assets.ts';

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
  await buildSiteTheme({ directory, modules: (await sourceSite(siteConfig)).modules, outDir: sourceOutput(), installRoot: install ? installRoot : undefined });
}

if (import.meta.main) {
  await buildTheme(parseThemeBuildArgs(process.argv.slice(2), true));
}
