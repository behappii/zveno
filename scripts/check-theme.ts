import { lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadTheme } from '@zveno/kernel/theme-loader';
import { extractThemeArchive } from '@zveno/kernel/themes/archive';
import { probeTheme } from '@zveno/kernel/themes/probe';
import type { SiteConfig } from '@zveno/module-kit';
import { ModuleRegistry } from '@zveno/module-kit/registry';
import type { TemplateProps } from '@zveno/theme-kit';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';

const checks = {
  default: {
    css: 'theme.css',
    styleMarker: '#2F5BEA',
    pageMarker: 'data-template="theme/cms/page"',
    assets: ['zveno-logo.svg', 'zveno-mark.svg'],
  },
  plain: {
    css: 'plain.css',
    styleMarker: 'var(--plain-accent)',
    pageMarker: 'class="plain-entry"',
    assets: ['plain-logo.png', 'tokens.css'],
  },
};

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

export async function assertSeparateBuildPaths(outputs: string[], installedPaths: string[], label = 'installed themes') {
  const installed = await Promise.all(installedPaths.map(async (path) => ({ path, canonical: await canonicalPath(path) })));
  for (const output of outputs) {
    const canonical = await canonicalPath(output);
    const conflict = installed.find((place) => overlaps(output, place.path) || overlaps(canonical, place.canonical));
    if (conflict) throw new Error(`Build output ${output} overlaps ${label} at ${conflict.path}.`);
  }
}

export async function checkTheme(name: keyof typeof checks, version: string, outDir = 'dist', site?: SiteConfig) {
  const themes = resolve(outDir, 'themes');
  const theme = await loadTheme(name, version, themes);
  const built = join(themes, name, version);
  const { css, styleMarker, pageMarker, assets } = checks[name];
  const server = await readFile(join(built, 'server/index.js'), 'utf8');
  const styles = await readFile(join(theme.assetsDir, css), 'utf8');
  if (!server.includes('svelte') || !styles.includes(styleMarker)) {
    throw new Error(`Theme ${name}@${version} does not contain the expected renderer or styles`);
  }

  const config = site ?? (await import('../site.config.ts')).siteConfig;
  const { requiredTemplates } = new ModuleRegistry(config.modules, config.locales);
  const builderOnly = !theme.manifest.templates.includes('cms/page') && theme.manifest.templates.includes('builder/page');
  const page = builderOnly ? 'builder/page' : 'cms/page';
  let checkedFallback = false;
  await probeTheme({
    ...theme,
    async render(template, props) {
      if (!checkedFallback && template === page && (builderOnly || props.entry?.type === 'page')) {
        await checkFallback(structuredClone(props));
        checkedFallback = true;
      }
      return theme.render(template, props);
    },
  }, requiredTemplates, config);
  if (!checkedFallback) throw new Error(`Theme ${name}@${version} has no page sample for ${page}`);

  // Exercise escaping and the unknown-block placeholder on the same site
  // and module data as the ordinary page, without mutating its sample.
  async function checkFallback(props: TemplateProps) {
    if (builderOnly) {
      props.builderPage = { title: '<Проверка>', roots: [{ type: 'unknown', props: {} }] };
    } else if (props.entry) {
      props.entry.title = '<Проверка>';
      props.entry.blocks = [{ type: 'unknown', version: 1, props: {} }];
    }
    const rendered = await theme.render(page, props);
    const fallback = props.locale === 'en' ? 'Unsupported block: unknown' : 'Неподдерживаемый блок: unknown';
    if (!rendered.head.includes('&lt;Проверка>')
      || !rendered.head.includes(`href="${theme.assetBase}/${css}"`)
      || !rendered.body.includes(builderOnly ? 'data-template="builder/page"' : pageMarker)
      || !rendered.body.includes(fallback)) {
      throw new Error(`Theme ${name}@${version} failed its render check`);
    }
  }

  const archive = resolve(outDir, `${name}-${version}.zip`);
  const temporary = await mkdtemp(join(tmpdir(), 'zveno-theme-check-'));
  try {
    const unpacked = join(temporary, 'theme');
    await extractThemeArchive(await readFile(archive), unpacked);
    for (const file of ['theme.json', 'server/index.js', ...[css, ...assets].map((asset) => `assets/${asset}`)]) {
      const [bundled, extracted] = await Promise.all([readFile(join(built, file)), readFile(join(unpacked, file))]);
      if (!bundled.equals(extracted)) throw new Error(`Theme ${name}@${version} ZIP does not match ${file}`);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }

  console.log(`Theme check passed for ${name}@${version}.`);
}

if (import.meta.main) {
  const { siteConfig } = await import('../site.config.ts');
  const outDir = 'dist';
  const themes = await Promise.all((['default', 'plain'] as const).map(async (name) => {
    const directory = `packages/theme-${name}`;
    const source = await readFile(join(directory, 'theme.json'), 'utf8');
    const manifest = themeManifestSchema.parse(JSON.parse(source));
    if (manifest.name !== name) throw new Error(`Invalid theme name in ${directory}/theme.json`);
    return { name, version: manifest.version, directory };
  }));

  if (process.argv.includes('--build')) {
    const installedRoots = new Set([resolve('themes'), resolve(process.env.THEMES_DIR || 'themes')]);
    await assertSeparateBuildPaths([
      resolve(outDir, 'admin'),
      resolve(outDir, 'islands'),
      resolve(outDir, 'islands/manifest.json'),
      ...themes.flatMap(({ name, version }) => {
        const output = resolve(outDir, 'themes', name, version);
        return [output, join(output, 'server'), join(output, 'theme.json'), resolve(outDir, `${name}-${version}.zip`)];
      }),
    ], [...installedRoots].flatMap((root) => [root, ...themes.map(({ name, version }) => join(root, name, version))]));

    const { buildSiteTheme } = await import('./lib/build-site-assets.ts');
    for (const { directory } of themes) await buildSiteTheme({ directory, modules: siteConfig.modules, outDir });
  }

  for (const { name, version } of themes) await checkTheme(name, version, outDir, siteConfig);
}
