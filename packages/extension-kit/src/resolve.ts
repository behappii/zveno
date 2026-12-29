import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { dependencyKey, manifest, name, version, type ExtensionManifest } from './manifest.ts';
import { checkComposition, checkMigrationHistory, hostMismatch } from './release-contracts.ts';
import { compareVersions, satisfies } from './semver.ts';

export type ReleasePackage = {
  manifest: ExtensionManifest;
  sha256: string;
  source: string;
  enabled: boolean;
  grants: string[];
};

export type ResolutionInput = {
  current: readonly ReleasePackage[];
  candidates: readonly ReleasePackage[];
  changes: readonly {
    key: string;
    /** Exact release. Omit to keep the current version. */
    version?: string;
    enabled?: boolean;
    grants?: readonly string[];
    /** Operator approval bound to the new publisher. */
    publisher?: string;
  }[];
  host: {
    core: string; moduleKit: string; admin?: string; ssr?: string;
    platform: string; arch: string;
    locales: readonly string[];
    permissions: readonly string[];
    migrationIds: readonly string[];
  };
  /** Raw theme.json files keyed by the SHA-256 of their verified ZIP. */
  themeFiles?: ReadonlyMap<string, Uint8Array>;
};

export type ReleasePlan = {
  packages: ReleasePackage[];
  skippedOptional: { from: string; key: string; reason: string }[];
};

const packageSchema = z.object({
  manifest, sha256: z.string().regex(/^[a-f0-9]{64}$/),
  source: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
  enabled: z.boolean(), grants: z.array(z.string()),
});
const changeSchema = z.strictObject({
  key: dependencyKey, version: version.optional(), enabled: z.boolean().optional(),
  grants: z.array(z.string()).optional(), publisher: name.optional(),
});
const hostSchema = z.object({
  core: version, moduleKit: version, admin: version.optional(), ssr: version.optional(),
  platform: z.string().regex(/^[a-z0-9_]+$/), arch: z.string().regex(/^[a-z0-9_]+$/),
  locales: z.array(z.string()), permissions: z.array(z.string()), migrationIds: z.array(z.string()),
});
export const packageKey = ({ manifest }: ReleasePackage) => `${manifest.kind}/${manifest.name}`;
const lexical = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const sortedDependencies = (record: ExtensionManifest['dependencies']) =>
  Object.entries(record).sort(([a], [b]) => lexical(a, b));

function checkGrants(item: ReleasePackage) {
  const available = new Set(item.manifest.capabilities);
  for (const grant of item.grants) {
    if (!available.delete(grant)) throw new Error(`${packageKey(item)}: неизвестное или повторное разрешение ${grant}`);
  }
}

export function parseReleasePackage(raw: unknown): ReleasePackage {
  const item = packageSchema.parse(raw);
  checkGrants(item);
  return item;
}

// The catalog supplies verified artifacts only. Its enabled flags and grants
// are never authority to run code or confer privileges on this site.
function prepare({ current, candidates, changes }: ResolutionInput) {
  const selected = new Map<string, ReleasePackage>();
  const catalog = new Map<string, Map<string, ReleasePackage>>();
  function add(raw: ReleasePackage) {
    const item = parseReleasePackage(raw);
    const key = packageKey(item);
    const { version } = item.manifest;
    const versions = catalog.get(key) ?? new Map<string, ReleasePackage>();
    const prior = versions.get(version);
    if (prior && (prior.sha256 !== item.sha256 || !isDeepStrictEqual(prior.manifest, item.manifest))) {
      throw new Error(`Несовпадение SHA-256 или манифеста: ${key}@${version}`);
    }
    if (!prior || item.source < prior.source) versions.set(version, item);
    catalog.set(key, versions);
    return item;
  }
  for (const raw of current) {
    const item = add(raw);
    const key = packageKey(item);
    if (selected.has(key)) throw new Error(`Повтор установленного пакета ${key}`);
    selected.set(key, item);
  }
  for (const raw of candidates) add(raw);

  const changed = new Set<string>();
  for (const raw of changes) {
    const { key, version, publisher, enabled, grants } = changeSchema.parse(raw);
    if (changed.has(key)) throw new Error(`Повтор изменения ${key}`);
    changed.add(key);
    const previous = selected.get(key);
    const next = !version || previous?.manifest.version === version ? previous : catalog.get(key)?.get(version);
    if (!next) throw new Error(`Недоступен пакет ${key}@${version ?? 'текущий'}`);
    const samePublisher = previous?.manifest.publisher === next.manifest.publisher;
    if ((publisher ?? previous?.manifest.publisher ?? next.manifest.publisher) !== next.manifest.publisher) {
      throw new Error(`${key}: смена издателя на ${next.manifest.publisher} не одобрена`);
    }
    if (previous && previous !== next) checkMigrationHistory(previous.manifest, next.manifest);
    const retained = previous && samePublisher
      ? previous.grants.filter(grant => next.manifest.capabilities.includes(grant)) : [];
    const item = { ...next, enabled: enabled ?? previous?.enabled ?? true, grants: grants ?? retained };
    checkGrants(item);
    selected.set(key, item);
  }
  // Start diagnostics at an explicit request when an existing package deeper
  // in its dependency tree is also pinned.
  const roots = [...changed].sort().concat([...selected.keys()].filter(key => !changed.has(key)).sort());
  return { selected, catalog, roots };
}

type Missing = { key: string; constraints: { range: string; path: string[] }[] };

function requiredDependencies(
  selected: ReadonlyMap<string, ReleasePackage>, roots: string[], host: ResolutionInput['host'],
): Missing[] {
  const checked = new Set<string>();
  const path = new Set<string>();
  const missing = new Map<string, Missing>();
  function visit(key: string) {
    if (checked.has(key)) return;
    if (path.has(key)) throw new Error(`Цикл зависимостей: ${[...path, key].join(' -> ')}`);
    path.add(key);
    const { manifest } = selected.get(key)!;
    const chain = [...path].join(' -> ');
    const mismatch = hostMismatch(manifest, host);
    if (mismatch) throw new Error(`${chain}: ${mismatch}`);
    for (const [dependency, range] of sortedDependencies(manifest.dependencies)) {
      const other = selected.get(dependency);
      if (!other) {
        const request = missing.get(dependency) ?? { key: dependency, constraints: [] };
        request.constraints.push({ range, path: [...path, dependency] });
        missing.set(dependency, request);
        continue;
      }
      const full = `${chain} -> ${dependency}`;
      if (!other.enabled) throw new Error(`${full}: пакет отключён`);
      if (!satisfies(other.manifest.version, range)) {
        throw new Error(`${full}: требуется ${range}, выбрана версия ${other.manifest.version}`);
      }
      visit(dependency);
    }
    checked.add(key);
    path.delete(key);
  }
  for (const key of roots) {
    if (!selected.get(key)!.enabled) continue;
    visit(key);
  }
  return [...missing.values()];
}

function order(selected: ReadonlyMap<string, ReleasePackage>): ReleasePlan {
  const keys = [...selected.keys()].sort();
  const edges = new Map<string, string[]>();
  const skippedOptional: ReleasePlan['skippedOptional'] = [];
  for (const key of keys) {
    const item = selected.get(key)!;
    if (item.enabled) edges.set(key, Object.keys(item.manifest.dependencies).sort());
  }

  function reaches(key: string, target: string, seen = new Set<string>()): boolean {
    if (key === target) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return edges.get(key)!.some(next => reaches(next, target, seen));
  }
  // Consider all mandatory edges first so optional integrations cannot
  // introduce a cycle, even if they happen to sort before their dependency.
  for (const [from, dependencies] of edges) {
    const { optionalDependencies } = selected.get(from)!.manifest;
    for (const [key, range] of sortedDependencies(optionalDependencies)) {
      const item = selected.get(key);
      let reason: string;
      if (!item) reason = 'Пакет отсутствует';
      else if (!item.enabled) reason = 'Пакет отключён';
      else if (!satisfies(item.manifest.version, range)) reason = `Требуется ${range}, выбрана версия ${item.manifest.version}`;
      else if (reaches(key, from)) reason = 'Цикл зависимостей';
      else {
        dependencies.push(key);
        continue;
      }
      skippedOptional.push({ from, key, reason });
    }
  }

  const packages: ReleasePackage[] = [];
  const visited = new Set<string>();
  function visit(key: string) {
    if (visited.has(key)) return;
    visited.add(key);
    for (const dep of edges.get(key)!) visit(dep);
    packages.push(selected.get(key)!);
  }
  for (const key of edges.keys()) visit(key);
  for (const key of keys) if (!edges.has(key)) packages.push(selected.get(key)!);
  return { packages, skippedOptional };
}

/** Resolve a local snapshot of verified manifests. No imports, SQL or catalog lookups. */
export function resolveRelease(input: ResolutionInput): ReleasePlan {
  const host = hostSchema.parse(input.host);
  const { selected, catalog, roots } = prepare(input);
  // An unsatisfiable set of ranges may have exponentially many combinations.
  // Share the limit across all branches, including failed transitive choices.
  const maxAttempts = 4096;
  let attempts = 0;
  type PublisherProbe = { key: string; publisher: string; path: string[] };
  const probes: PublisherProbe[] = [];

  function candidatesFor({ key, constraints }: Missing, probe?: PublisherProbe) {
    const { path } = constraints[0];
    const chain = path.join(' -> ');
    const available = [...catalog.get(key)?.values() ?? []];
    const versions = available
      .filter(item => constraints.every(({ range }) => satisfies(item.manifest.version, range)))
      .sort(({ manifest: a }, { manifest: b }) => compareVersions(b.version, a.version) || lexical(a.version, b.version));
    if (!versions.length) {
      const requirements = constraints.map(({ path, range }) => `${path.join(' -> ')} ${range}`);
      throw new Error(`Нет совместимой версии: ${requirements.join(', ')}`);
    }
    const compatible = versions.filter(item => !hostMismatch(item.manifest, host));
    if (!compatible.length) throw new Error(`${chain}: ${hostMismatch(versions[0].manifest, host)}`);
    const choices = probe?.key === key ? compatible.filter(item => item.manifest.publisher !== probe.publisher) : compatible;
    return { key, chain, path, available, choices, priority: probe?.path.indexOf(key) ?? -1 };
  }

  // An older ancestor can drop the probed package. Only keep branches where
  // an unresolved mandatory edge could still introduce another publisher.
  // The graph is an overestimate: the solver checks joint constraints later.
  function canReachPublisher(choices: ReleasePackage[], probe: PublisherProbe) {
    const pending = new Set(choices);
    for (const { manifest } of pending) {
      for (const [key, range] of Object.entries(manifest.dependencies)) {
        if (selected.has(key)) continue;
        for (const item of catalog.get(key)?.values() ?? []) {
          if (pending.has(item) || !satisfies(item.manifest.version, range) || hostMismatch(item.manifest, host)) continue;
          if (key !== probe.key) pending.add(item);
          else if (item.manifest.publisher !== probe.publisher) return true;
        }
      }
    }
    return false;
  }

  function solve(probe?: PublisherProbe): ReleasePlan | undefined {
    const missing = requiredDependencies(selected, roots, host);
    if (!missing.length) {
      // Another version of an ancestor may omit this dependency altogether.
      // That is not evidence that a different publisher can provide it.
      if (probe && !selected.has(probe.key)) return;
      checkComposition(selected, input);
      return order(selected);
    }
    // Test the most constrained dependency first. For an alternative publisher
    // follow its dependency path before enumerating unrelated versions.
    const pending = missing.map(request => candidatesFor(request, probe))
      .sort((a, b) => b.priority - a.priority || a.choices.length - b.choices.length);
    const next = probe && !selected.has(probe.key) && pending[0].key !== probe.key
      ? pending.find(request => canReachPublisher(request.choices, probe)) : pending[0];
    if (!next?.choices.length) return;
    const { key, chain, path, available, choices } = next;
    // Backtrack only over newly required dependencies. A pinned release or
    // explicit request cannot be replaced to satisfy a different constraint.
    let firstError: unknown;
    for (const item of choices) {
      const { publisher } = item.manifest;
      if (++attempts > maxAttempts) {
        throw new Error(`Превышен предел перебора (${maxAttempts}). Укажите точные версии для ${chain}`);
      }
      selected.set(key, { ...item, enabled: true, grants: [] });
      try {
        const result = solve(probe);
        if (!result) continue;
        if (!probe && available.some(other => other.manifest.publisher !== publisher && !hostMismatch(other.manifest, host))) {
          probes.push({ key, publisher, path });
        }
        return result;
      } catch (error) {
        if (attempts > maxAttempts) throw error;
        firstError ??= error;
      } finally {
        selected.delete(key);
      }
    }
    if (!probe) throw firstError;
  }
  const plan = solve()!;
  // Revisit the original pins, not just the current branch. An alternative
  // publisher may need a different version of an upstream dependency.
  for (const probe of probes) {
    if (solve(probe)) throw new Error(`${probe.path.join(' -> ')}: несколько издателей, выберите точную версию`);
  }
  return plan;
}
