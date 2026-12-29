import { lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { defaultArchiveLimits, parseExtensionDescriptor } from '@zveno/extension-kit';
import { defineModule, defineSiteConfig, type ModuleDefinition, type SiteConfig } from '@zveno/module-kit';
import { checkAdminDefinition, ModuleRegistry } from '@zveno/module-kit/registry';
import { assertLinkedSources } from './build-paths.ts';
import { inspectPath, readJson } from './site-transfer/files.ts';

const state = resolve('.zveno');
export const moduleLinksPath = join(state, 'modules.json');
const namePattern = /^[a-z][a-z0-9-]{0,63}$/;
const linksSchema = z.array(z.strictObject({
  name: z.string().regex(namePattern),
  directory: z.string().refine(path => !path.includes('\0') && isAbsolute(path) && resolve(path) === path),
}));
type ModuleLink = z.infer<typeof linksSchema>[number];

function sourceMode() {
  return (process.env.ZVENO_RELEASE_MODE || 'source') === 'source';
}

async function stateDirectory() {
  const dir = await inspectPath(state);
  if (!dir) return false;
  if (!dir.isDirectory() || (dir.mode & 0o022) || (process.getuid && dir.uid !== process.getuid())) {
    throw new Error('Expected a local .zveno directory writable only by its owner.');
  }
  return true;
}

function checkNames(entries: readonly { name: string }[]) {
  const names = new Set<string>();
  for (const { name } of entries) {
    if (names.has(name)) throw new Error('Duplicate module: ' + name);
    names.add(name);
  }
}

function parseLinks(value: unknown): ModuleLink[] {
  const links = linksSchema.parse(value);
  checkNames(links);
  if (new Set(links.map(link => link.directory)).size !== links.length) throw new Error('Duplicate module directory.');
  return links;
}

async function readState(): Promise<ModuleLink[]> {
  if (!await stateDirectory()) return [];
  const file = await inspectPath(moduleLinksPath);
  if (!file) return [];
  if (!file.isFile() || file.nlink !== 1 || (file.mode & 0o077) || (process.getuid && file.uid !== process.getuid())) {
    throw new Error('Expected a private regular file at .zveno/modules.json.');
  }
  return parseLinks(await readJson(moduleLinksPath, defaultArchiveLimits.maxManifestBytes));
}

async function outputEntries(directory: string) {
  return readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
}

async function assertLinkDirectories(roots: readonly string[], devOutputRoot?: string) {
  if (!roots.length) return;
  await assertLinkedSources([state], roots);
  const outputRoots = [resolve('dist')];
  if (devOutputRoot) outputRoots.push(resolve(devOutputRoot));
  for (const root of new Set(outputRoots)) {
    const themes = join(root, 'themes');
    await assertLinkedSources([
      root, join(root, 'admin'), join(root, 'admin/assets'), join(root, 'islands'), join(root, 'islands/manifest.json'), themes,
    ], roots);

    // Existing output files may refer to source files through symbolic or hard links.
    const outputs = (await outputEntries(root))
      .filter(item => (item.isFile() || item.isSymbolicLink()) && item.name.toLowerCase().endsWith('.zip'))
      .map(item => join(root, item.name));
    for (const theme of await outputEntries(themes)) {
      if (!theme.isDirectory() && !theme.isSymbolicLink()) continue;
      const directory = join(themes, theme.name);
      await assertLinkedSources([directory], roots);
      for (const version of await outputEntries(directory)) {
        if (!version.isDirectory() && !version.isSymbolicLink()) continue;
        const output = join(directory, version.name);
        outputs.push(output, join(output, 'assets'), join(output, 'server'), join(output, 'theme.json'));
      }
    }
    await assertLinkedSources(outputs, roots);
  }
}

// The watcher needs the roots even when the module descriptor or entry is missing or invalid.
export async function readLinkState(devOutputRoot?: string): Promise<readonly ModuleLink[]> {
  const links = await readState();
  await assertLinkDirectories(links.map(link => link.directory), devOutputRoot);
  return links;
}

async function inspectSource(directory: string) {
  const manifest = join(directory, 'extension.json');
  const entry = join(directory, 'src/extension.ts');
  if (await realpath(directory) !== directory || !(await lstat(join(directory, 'src'))).isDirectory()) {
    throw new Error('Expected a module directory without symbolic links.');
  }
  for (const file of [manifest, entry]) {
    const info = await lstat(file);
    if (!info.isFile() || info.nlink !== 1) throw new Error('Expected regular module files without links.');
  }
  const descriptor = parseExtensionDescriptor(await readJson(manifest, defaultArchiveLimits.maxManifestBytes));
  if (descriptor.kind !== 'module') throw new Error('Expected a module in extension.json.');
  return { descriptor, entry };
}

async function readSources(links: readonly ModuleLink[]) {
  const sources = [];
  for (const link of links) {
    const source = await inspectSource(link.directory);
    if (source.descriptor.name !== link.name) throw new Error('Linked module changed its name: ' + link.name);
    sources.push({ link, ...source });
  }
  return sources;
}

export async function readModuleLinks(devOutputRoot?: string): Promise<readonly ModuleLink[]> {
  const links = await readLinkState(devOutputRoot);
  return (await readSources(links)).map(source => source.link);
}

export async function linkCommand(args: readonly string[], site: SiteConfig, devOutputRoot?: string): Promise<string> {
  const [action, value] = args;
  if (args.length !== 2 || !value || value.startsWith('-') || value.includes('\0')
    || (action !== 'link' && action !== 'unlink') || (action === 'unlink' && !namePattern.test(value))) {
    throw new Error('Usage: cms module link <directory> | cms module unlink <name>');
  }
  if (process.env.NODE_ENV === 'production' || !sourceMode()) {
    throw new Error('Module links are only available for local development from source.');
  }
  const requestedPath = action === 'link' ? resolve(value) : undefined;
  let newLink: ModuleLink | undefined;
  if (requestedPath) {
    const links = await readState();
    await assertLinkDirectories([requestedPath, ...links.map(link => link.directory)], devOutputRoot);
    if (!(await lstat(requestedPath)).isDirectory()) throw new Error('Expected a module directory without symbolic links.');
    const directory = await realpath(requestedPath);
    const { descriptor } = await inspectSource(directory);
    newLink = { name: descriptor.name, directory };
  }
  if (!await stateDirectory()) await mkdir(state, { mode: 0o700 });
  // The exclusive staging file also serializes read-modify-write across CLI processes.
  const pending = moduleLinksPath + '.tmp';
  const file = await open(pending, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('A module link update is in progress or was interrupted. Check .zveno/modules.json.tmp.');
  });
  try {
    // Unlink must still work when a checkout has moved, overlaps a build or no longer builds.
    const links = await readState();
    const name = newLink?.name ?? value;
    if (newLink) {
      if (links.some(link => link.directory === newLink.directory)) throw new Error('Duplicate module directory.');
      links.push(newLink);
      await assertLinkDirectories(links.map(link => link.directory), devOutputRoot);
      checkNames([...site.modules, ...links]);
    } else {
      const index = links.findIndex(link => link.name === name);
      if (index === -1) throw new Error('Module is not linked: ' + name);
      links.splice(index, 1);
    }
    const json = JSON.stringify(links, null, 2) + '\n';
    if (Buffer.byteLength(json) > defaultArchiveLimits.maxManifestBytes) throw new Error('Too many linked modules.');
    await file.writeFile(json);
    await file.close();
    await rename(pending, moduleLinksPath);
    return (action === 'link' ? 'Linked ' : 'Unlinked ') + name + ' for local development.';
  } catch (error) {
    await file.close();
    await unlink(pending);
    throw error;
  }
}

type Composer = (owners: readonly ModuleDefinition[]) => ModuleDefinition[];

export async function withDevModules(site: SiteConfig, links?: readonly ModuleLink[], devOutputRoot?: string): Promise<SiteConfig> {
  if (process.env.NODE_ENV !== 'development' || process.env.ZVENO_DEV_MODULES !== '1' || !sourceMode()) return site;
  const snapshot = links === undefined ? await readLinkState(devOutputRoot) : parseLinks(links);
  if (links !== undefined) await assertLinkDirectories(snapshot.map(link => link.directory), devOutputRoot);
  const sources = await readSources(snapshot);
  if (!sources.length) return site;
  checkNames([...site.modules, ...sources.map(source => source.link)]);
  const definitions = new Map(site.modules.map(module => [module.name, defineModule(module)]));
  const composers = new Map<string, Composer>();
  const sdk = createRequire(import.meta.url).resolve('@zveno/module-kit');
  for (const { descriptor, entry } of sources) {
    const { name, version } = descriptor;
    if (createRequire(entry).resolve('@zveno/module-kit') !== sdk) {
      throw new Error('Linked module must use the site SDK: ' + name);
    }
    const imported = await import(pathToFileURL(entry).href);
    if (imported.default?.name !== name || imported.default.version !== version) {
      throw new Error('Linked module identity mismatch: ' + name);
    }
    definitions.set(name, defineModule(imported.default));
    if (imported.compose !== undefined || descriptor.builderHost) {
      if (typeof imported.compose !== 'function') throw new Error('Invalid module composer: ' + name);
      composers.set(name, imported.compose);
    }
  }
  for (const [name, compose] of composers) {
    const remaining = new Map([...definitions].map(([key, module]) => [key, module.version]));
    const composed = compose([...definitions.values()].filter(module => module.name !== name));
    if (!Array.isArray(composed) || composed.length !== definitions.size
      || composed.some(module => module.version !== remaining.get(module.name) || !remaining.delete(module.name))) {
      throw new Error('Composer changed the module set: ' + name);
    }
    for (const module of composed) definitions.set(module.name, defineModule(module));
  }
  const registry = new ModuleRegistry([...definitions.values()], site.locales);
  for (const module of registry.modules) if (module.admin) checkAdminDefinition(module.name, module.admin);
  return defineSiteConfig({ ...site, modules: registry.modules });
}
