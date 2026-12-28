import { lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadTheme } from '../packages/kernel/src/theme-loader.ts';
import { extractThemeArchive } from '../packages/kernel/src/themes/archive.ts';
import { themeManifestSchema } from '../packages/theme-kit/src/manifest.ts';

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

export async function checkTheme(name: keyof typeof checks, version: string, outDir = 'dist') {
  const themes = resolve(outDir, 'themes');
  const theme = await loadTheme(name, version, themes);
  const built = join(themes, name, version);
  const { css, styleMarker, pageMarker, assets } = checks[name];
  const server = await readFile(join(built, 'server/index.js'), 'utf8');
  const styles = await readFile(join(theme.assetsDir, css), 'utf8');
  if (!server.includes('svelte') || !styles.includes(styleMarker)) {
    throw new Error(`Theme ${name}@${version} does not contain the expected renderer or styles`);
  }

  const builderOnly = !theme.manifest.templates.includes('cms/page') && theme.manifest.templates.includes('builder/page');
  const rendered = await theme.render(builderOnly ? 'builder/page' : 'cms/page', {
    builderPage: builderOnly ? { title: '<Проверка>', roots: [{ type: 'unknown', props: {} }] } : undefined,
    entry: builderOnly ? null : {
      id: 1,
      type: 'page',
      locale: 'ru',
      translationGroup: '00000000-0000-4000-8000-000000000001',
      slug: 'home',
      status: 'published',
      title: '<Проверка>',
      data: { subtitle: 'Safe text' },
      blocks: [{ type: 'unknown', version: 1, props: {} }],
    },
    site: { name: 'Zveno', locales: ['ru', 'en'], defaultLocale: 'ru' },
    settings: {},
    locale: 'ru',
    assetBase: theme.assetBase,
    translations: [],
  });

  if (!rendered.head.includes('&lt;Проверка>')
    || !rendered.head.includes(`href="${theme.assetBase}/${css}"`)
    || !rendered.body.includes(builderOnly ? 'data-template="builder/page"' : pageMarker)
    || !rendered.body.includes('Неподдерживаемый блок: unknown')) {
    throw new Error(`Theme ${name}@${version} failed its render check`);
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

    const [{ siteConfig }, { buildSiteTheme }] = await Promise.all([
      import('../site.config.ts'), import('./lib/build-site-assets.ts'),
    ]);
    for (const { directory } of themes) await buildSiteTheme({ directory, modules: siteConfig.modules, outDir });
  }

  for (const { name, version } of themes) await checkTheme(name, version, outDir);
}
