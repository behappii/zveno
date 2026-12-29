import { lstatSync, watch, type FSWatcher } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export type DevSources = {
  root: string;
  linkedRoots: readonly string[];
  unlinked?: readonly string[];
  renderSources: readonly string[];
  assetSources?: readonly string[];
};
export type DevChange = { path: string; kind: 'server' | 'theme' | 'client' | 'migration' | 'asset' };
const trees = ['modules', 'packages', 'examples', 'design', 'scripts', '.zveno'];

function inside(root: string, file: string) {
  const local = relative(root, file);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) return;
  return local.split(sep).join('/');
}

/** HMR owns browser-only files. Never restart on output, local data or migration edits. */
export function classifyChange(sources: DevSources, path: string): DevChange['kind'] | undefined {
  const project = inside(sources.root, path);
  // A nested project can still be reported by a workspace or parent watcher
  // after unlink. The most specific linked/unlinked directory wins.
  let owner = '';
  for (const root of sources.linkedRoots) {
    if (root.length > owner.length && inside(root, path)) owner = root;
  }
  if (sources.unlinked?.some(root => root.length > owner.length && inside(root, path))) return;
  const external = owner ? inside(owner, path) : undefined;
  const local = external ?? project;
  if (!local) return;
  if (!external && local === '.zveno/modules.json') return 'server';
  if (/(^|\/)(?:\.|node_modules\/|dist\/|coverage\/)/.test(local)) return;
  if (!external && !trees.includes(local.split('/')[0]) && !/^[^/]+\.(?:m?[jt]s|json)$/.test(local)) return;
  if (local.endsWith('.sql')) return 'migration';
  if (sources.assetSources?.some(root => path === root || inside(root, path))) return 'asset';
  if (sources.renderSources.includes(path) || /^packages\/theme-(?!kit(?:\/|$))/.test(local)
    || /^packages\/theme-kit\/src\/.*\.svelte$/.test(local)) return 'theme';
  // A browser component may itself use a blocks/ or templates/ subdirectory.
  if (/(?:^|\/)(admin|islands)\/.*\.svelte$/.test(local)) return 'client';
  if (/(?:^|\/)(templates|blocks)\/.*\.svelte$/.test(local)) return 'theme';
  if (/\.(svelte|svelte\.ts|css|scss|less|woff2?|svg)$/.test(local)
    || /^(?:packages\/admin\/src\/|design\/)/.test(local)
    || /(?:^|\/)(admin|islands)\/.*\.[jt]s$/.test(local)) return 'client';
  if (/\.(?:[cm]?[jt]s|json)$/.test(local)) return 'server';
}

/** Watch inputs only. Recreate on a new composition so unlinked roots are released. */
export function watchDevSources(
  sources: DevSources, notify: (batch: DevChange[]) => void, failure: (error: Error) => void,
  immediate = false,
) {
  const watchers = new Map<string, FSWatcher>();
  const pending = new Map<string, DevChange>();
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  function changed(path: string) {
    if (closed) return;
    const kind = classifyChange(sources, path);
    // FSEvents can report a directory touched by recursive asset copying,
    // even though none of its source files changed. Avoid a rebuild loop.
    if (!kind || lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return;
    if (immediate) return notify([{ kind, path }]);
    pending.set(path, { kind, path });
    clearTimeout(timer);
    timer = setTimeout(() => {
      const batch = [...pending.values()];
      pending.clear();
      if (!closed) notify(batch);
    }, 140);
  }
  function add(dir: string, recursive: boolean) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || watchers.has(dir)) return;
    const watcher = watch(dir, { recursive, persistent: immediate }, (_event, file) => {
      if (!file || closed) return;
      const path = resolve(dir, file);
      if (!recursive && trees.includes(file)) {
        try {
          watchers.get(path)?.close();
          watchers.delete(path);
          add(path, true);
          if (file === '.zveno') changed(join(path, 'modules.json'));
        } catch (error) { failure(error as Error); }
      } else changed(path);
    });
    watcher.on('error', failure);
    watchers.set(dir, watcher);
  }
  function close() {
    closed = true;
    clearTimeout(timer);
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  }
  try {
    add(sources.root, false);
    for (const tree of trees) add(join(sources.root, tree), true);
    for (const dir of sources.linkedRoots) add(dir, true);
  } catch (error) { close(); throw error; }
  return { close };
}

// Preserve the complete set of dirty inputs until one build reaches a quiet
// commit point. Replacing a watcher or finishing an earlier build loses none.
export function queueChanges(
  refresh: (batch: DevChange[], stale: () => boolean) => Promise<void>,
  failure: (error: unknown) => void, debounce = 140,
) {
  let sequence = 0;
  let running: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const pending = new Map<string, DevChange>();
  function schedule() {
    if (running || closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const current = sequence;
      const stale = () => closed || current !== sequence;
      // Keep failed work for the next save. A failed module rebuild can be
      // repaired by editing only its Svelte page or island.
      running = refresh([...pending.values()], stale).then(() => {
        if (!stale()) pending.clear();
      }, failure).finally(() => {
        running = undefined;
        if (stale()) schedule();
      });
    }, debounce);
  }
  return {
    push(batch: DevChange[]) {
      if (closed) return;
      for (const change of batch) pending.set(change.path, change);
      sequence++;
      schedule();
    },
    async close() {
      closed = true;
      clearTimeout(timer);
      await running;
      pending.clear();
    },
  };
}
