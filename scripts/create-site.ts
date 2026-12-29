import { spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const templateFiles = [
  '.bun-version', '.dockerignore', '.env.deploy.example', '.env.example', '.gitignore',
  'Dockerfile', 'LICENSE', 'TRADEMARKS.md', 'TRADEMARKS.ru.md', 'THIRD_PARTY_NOTICES', 'bun.lock', 'bunfig.toml',
  'compose.deploy.yml', 'docker-compose.yml', 'package.json', 'site.config.ts', 'site.locales.ts',
  'svelte.config.js', 'tsconfig.json', 'tsconfig.svelte.json',
];
if ((await readdir(source)).includes('cms.config.ts')) templateFiles.push('cms.config.ts');
const sourceDirectories = ['design', 'examples', 'scripts', 'tests', 'types'];
const workspaceDirectories = ['modules', 'packages'];
const templateDirectories = [...sourceDirectories, ...workspaceDirectories];
const templateDocs = ['DEPLOYMENT', 'DESIGN', 'EXTENSIONS', 'SITE_TRANSFER', 'THEME_AUTHORING']
  .flatMap(name => [name + '.md', name + '.ru.md'])
  .concat('page-builder.ru.md', 'page-builder-acceptance.ru.md');
const generatedDirectories = new Set(['coverage', 'dist', 'node_modules', 'playwright-report', 'test-results']);
const corePackages = ['admin', 'block-kit', 'db', 'extension-kit', 'extension-runtime', 'kernel', 'module-kit', 'theme-kit'];
const emptyDirectories = ['design', 'scripts', 'types'];

async function prepareEmptyWorkspace(staged: string) {
  const file = join(staged, 'package.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.zveno = { profile: 'empty' };
  manifest.workspaces = ['packages/*', 'design'];
  const included = new Set([...corePackages, 'design'].map(name => '@zveno/' + name));
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const dependencies = manifest[section] ?? {};
    for (const name of Object.keys(dependencies)) {
      if (dependencies[name].startsWith('workspace:') && !included.has(name)) delete dependencies[name];
    }
  }
  delete manifest.devDependencies.playwright;
  for (const name of Object.keys(manifest.scripts)) {
    if (name.startsWith('test') || ['theme:check', 'packages:check', 'forms:purge'].includes(name)) delete manifest.scripts[name];
  }
  manifest.scripts.check = 'bun run typecheck && bun run lint && bun run svelte:check && bun run admin:build && bun run islands:build';
  await writeFile(file, JSON.stringify(manifest, null, 2) + '\n');

  // Let Bun prune the original lock, preserving pinned versions and integrity hashes.
  const lock = spawnSync(process.execPath, ['--no-env-file', 'install', '--lockfile-only', '--offline', '--ignore-scripts'], {
    cwd: staged, stdio: 'ignore', timeout: 15_000,
  });
  if (lock.status !== 0) throw new Error('Could not prepare bun.lock for the empty site.');
}

function containsPath(directory: string, path: string) {
  const fromDirectory = relative(directory, path);
  return !isAbsolute(fromDirectory) && fromDirectory !== '..' && !fromDirectory.startsWith('..' + sep);
}

function isTemplateEntry(name: string) {
  return !name.startsWith('.') && !generatedDirectories.has(name) && !name.endsWith('.log');
}

async function overlapsTemplate(path: string) {
  const required = [...templateFiles, ...templateDirectories, 'docs', ...templateDocs.map((file) => join('docs', file))];
  if (required.some((entry) => containsPath(path, join(source, entry)))) return true;
  if (!containsPath(source, path)) return false;

  const parts = relative(source, path).split(sep);
  if (!parts.every(isTemplateEntry)) return false;
  const [root, workspace] = parts;
  if (sourceDirectories.includes(root)) return true;
  if (!workspace || !workspaceDirectories.includes(root)) return false;

  // The workspace manifest distinguishes a source package from a data-only sibling.
  const manifest = await lstat(join(source, root, workspace, 'package.json')).catch((error) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return undefined;
  });
  return manifest?.isFile() ?? false;
}

async function installationDirectories() {
  const excluded = new Set<string>();
  for (const key of ['THEMES_DIR', 'UPLOADS_DIR'] as const) {
    const configured = process.env[key];
    if (!configured) continue;
    const directory = resolve(source, configured);
    const canonical = await realpath(directory).catch((error) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return directory;
      if (!containsPath(source, directory) && (error.code === 'EACCES' || error.code === 'EPERM')) return directory;
      throw error;
    });
    for (const path of new Set([directory, canonical])) {
      if (await overlapsTemplate(path)) {
        throw new Error(`${key} overlaps the site template at ${path}.`);
      }
      excluded.add(path);
    }
  }
  return excluded;
}

async function copyTemplateFile(from: string, to: string) {
  if (!(await lstat(from)).isFile()) throw new Error(`Expected a template file at ${from}.`);
  await copyFile(from, to);
}

async function copyTemplateDirectory(from: string, to: string, excluded: ReadonlySet<string>) {
  if (!(await lstat(from)).isDirectory()) throw new Error(`Expected a template directory at ${from}.`);
  await mkdir(to);
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (!isTemplateEntry(entry.name)) continue;
    const entrySource = join(from, entry.name);
    if (excluded.has(entrySource)) continue;
    const entryTarget = join(to, entry.name);
    if (entry.isDirectory()) await copyTemplateDirectory(entrySource, entryTarget, excluded);
    else if (entry.isFile()) await copyTemplateFile(entrySource, entryTarget);
  }
}

export async function createSite(path: string, profile?: 'empty') {
  const target = resolve(path);
  const exists = await lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (exists) throw new Error(`Destination already exists at ${target}.`);

  const excluded = await installationDirectories();
  const packagePath = join(source, 'package.json');
  if (!(await lstat(packagePath)).isFile()) throw new Error(`Expected a template file at ${packagePath}.`);
  const manifest = JSON.parse(await readFile(packagePath, 'utf8'));
  const empty = profile === 'empty' || manifest.zveno?.profile === 'empty';
  if (empty) {
    for (const file of ['check-packages.ts', 'measure-admin.ts', 'measure-bun.mjs', 'measure-feeds.mjs',
      'lib/benchmark-load.mjs', 'lib/benchmark-usage.ts']) {
      excluded.add(join(source, 'scripts', file));
    }
  }
  const staged = await mkdtemp(join(dirname(target), '.zveno-create-'));
  try {
    for (const file of templateFiles) {
      if (empty && file === 'cms.config.ts') continue;
      if (profile === 'empty' && file === 'site.config.ts') continue;
      await copyTemplateFile(join(source, file), join(staged, file));
    }
    for (const dir of empty ? emptyDirectories : templateDirectories) {
      await copyTemplateDirectory(join(source, dir), join(staged, dir), excluded);
    }
    if (empty) {
      if (profile === 'empty') {
        await copyTemplateFile(join(staged, 'scripts/templates/empty-site.config.ts.txt'), join(staged, 'site.config.ts'));
      }
      if (!(await lstat(join(source, 'packages'))).isDirectory()) throw new Error('Expected a packages directory.');
      await mkdir(join(staged, 'packages'));
      for (const name of corePackages) {
        await copyTemplateDirectory(join(source, 'packages', name), join(staged, 'packages', name), excluded);
      }
      await prepareEmptyWorkspace(staged);
    }
    // Rebase template links from scripts/templates/ to the new site root.
    for (const suffix of ['.md', '.ru.md']) {
      const name = empty ? 'empty-readme' : 'site-readme';
      const template = await readFile(join(staged, 'scripts/templates', name + suffix), 'utf8');
      const readme = template.replaceAll('](../../', '](').replaceAll('](' + name + '.', '](README.');
      await writeFile(join(staged, 'README' + suffix), readme);
    }
    const docsSource = join(source, 'docs');
    if (!(await lstat(docsSource)).isDirectory()) throw new Error(`Expected a template directory at ${docsSource}.`);
    await mkdir(join(staged, 'docs'));
    for (const file of templateDocs) {
      if (empty && !file.startsWith('DEPLOYMENT.') && !file.startsWith('SITE_TRANSFER.')) continue;
      const destination = join(staged, 'docs', file);
      await copyTemplateFile(join(docsSource, file), destination);
      if (empty && file.startsWith('DEPLOYMENT.')) {
        // The CMS README sections and the theme authoring guide belong to the full template.
        const guide = await readFile(destination, 'utf8');
        await writeFile(destination, guide.replace(/\[([^\]]+)\]\((?:THEME_AUTHORING|EXTENSIONS|\.\.\/README)[^)]*\)/g, '$1'));
      }
    }
    for (const dir of ['themes', 'uploads']) {
      await mkdir(join(staged, dir));
      await writeFile(join(staged, dir, '.gitkeep'), '');
    }

    // Reserve the path exclusively before replacing the empty reservation.
    await mkdir(target);
    try { await rename(staged, target); }
    catch (error) {
      await rmdir(target);
      throw error;
    }
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
  console.log(`Created site at ${target}.`);
}
