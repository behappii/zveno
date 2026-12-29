import { createHash } from 'node:crypto';
import { themeManifestSchema } from '@zveno/theme-kit/manifest';
import type { ExtensionManifest } from './manifest.ts';
import type { ReleasePackage, ResolutionInput } from './resolve.ts';
import { satisfies } from './semver.ts';

export function hostMismatch({ requires }: ExtensionManifest, host: ResolutionInput['host']): string | undefined {
  for (const api of ['core', 'moduleKit', 'admin', 'ssr'] as const) {
    const range = requires[api];
    const actual = host[api];
    if (range && (!actual || !satisfies(actual, range))) {
      return `требуется ${api} ${range}, доступно ${actual ?? 'нет'}`;
    }
  }
  const platform = `${host.platform}-${host.arch}`;
  if (requires.platforms && !requires.platforms.includes(platform)) {
    return `платформа ${platform} не поддерживается`;
  }
}

// theme.json is already inventoried in the signed manifest. Do not copy its
// template list into extension.json or trust a separate catalog description.
function themeContract({ manifest, sha256 }: ReleasePackage, files: ResolutionInput['themeFiles']) {
  const entry = manifest.files.find(file => file.path === 'theme.json')!;
  const bytes = files?.get(sha256);
  if (!bytes || bytes.byteLength !== entry.size || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    throw new Error(`Отсутствует или изменён theme.json для theme/${manifest.name}`);
  }
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  const result = themeManifestSchema.safeParse(raw);
  if (!result.success || result.data.name !== manifest.name || result.data.version !== manifest.version) {
    throw new Error(`Неверный theme.json для theme/${manifest.name}`);
  }
  return { templates: new Set(result.data.templates), blocks: result.data.blocks, acceptsFallback: manifest.capabilities.includes('ssr') };
}

function namespace(label: string, reserved: readonly string[] = []) {
  const owners = new Map(reserved.map(key => [key, 'kernel']));
  return (key: string, owner: string) => {
    const previous = owners.get(key);
    if (previous) throw new Error(`Конфликт ${label} ${key}: ${previous} и ${owner}`);
    owners.set(key, owner);
  };
}

// Backfills use legacy <id>-v<N> markers shared with the source installer.
// Module names may themselves contain hyphens, so a prefix is not an owner.
export function checkTaskNamespaces(
  manifests: readonly Pick<ExtensionManifest, 'kind' | 'name' | 'migrations' | 'backfills'>[],
  reserved: readonly string[] = [],
) {
  const owners = new Map<string, string>();
  for (const manifest of manifests) {
    for (const { id } of manifest.backfills ?? []) {
      const key = manifest.kind + '/' + manifest.name;
      const previous = owners.get(id);
      if (previous && previous !== key) throw new Error('Конфликт задания ' + id);
      owners.set(id, key);
    }
  }
  const check = (id: string) => {
    if (owners.has(id) || owners.has(id.replace(/-v[1-9]\d*$/, ''))) {
      throw new Error('Конфликт журнала миграций ' + id);
    }
  };
  for (const id of reserved) check(id);
  for (const { migrations } of manifests) for (const { id } of migrations) check(id);
}

export function checkComposition(
  selected: ReadonlyMap<string, ReleasePackage>, { current, host, themeFiles }: ResolutionInput,
) {
  const prefix = namespace('маршрута', ['api', 'admin', 'themes', 'media']);
  const alias = namespace('псевдонима блока');
  const permission = namespace('права', host.permissions);
  const migration = namespace('миграции', host.migrationIds);
  checkTaskNamespaces([...current, ...selected.values()].map(item => item.manifest), host.migrationIds);
  const required: string[] = [];
  const fallbacks = new Set<string>();
  const themes = new Map<string, ReturnType<typeof themeContract>>();
  const legacyBlocks = new Map<string, string[]>();
  const builders = [...selected.values()].filter(item => item.enabled && item.manifest.builderHost);
  if (builders.length > 1) {
    const names = builders.map(item => item.manifest.name).sort();
    throw new Error('Роль builderHost одновременно объявили ' + names.join(', '));
  }
  for (const locale of host.locales) prefix(locale, 'locale');
  // An upgrade can omit old SQL without freeing the corresponding journal IDs.
  for (const { manifest } of current) {
    const key = `${manifest.kind}/${manifest.name}`;
    const next = selected.get(key)!.manifest;
    if (next.version === manifest.version) continue;
    const retained = new Set(next.migrations.map(step => step.id));
    for (const { id } of manifest.migrations) if (!retained.has(id)) migration(id, key);
  }
  for (const key of [...selected.keys()].sort()) {
    const item = selected.get(key)!;
    const { manifest } = item;
    // Disabled packages retain their schema and migration history.
    for (const { id } of manifest.migrations) migration(id, key);
    if (!item.enabled) continue;
    for (const path of manifest.publicPrefixes ?? []) prefix(path, key);
    // Targets contribute routes only when the host composes the active owners.
    if (builders.length) {
      for (const { name, path } of manifest.builderTargets ?? []) prefix(path.split('/')[1], key + '/' + name);
    }
    for (const name of Object.keys(manifest.blockAliases ?? {})) alias(name, key);
    // Mirror theme-kit/build: a module without an explicit alias map can
    // provide implicit short keys, except for its qualified-only Builder blocks.
    if (manifest.blockAliases === undefined && manifest.blocks) {
      const builder = new Set(manifest.builderBlocks);
      legacyBlocks.set(key, manifest.blocks.filter(name => !builder.has(name)));
    }
    for (const name of manifest.permissions ?? []) permission(name, key);
    for (const name of manifest.templates ?? []) {
      const id = `${manifest.name}/${name}`;
      required.push(id);
      if (manifest.entrypoints.ssr && manifest.capabilities.includes('ssr')) fallbacks.add(id);
    }
    if (manifest.kind === 'theme') themes.set(key, themeContract(item, themeFiles));
  }
  if (required.length && !themes.size) throw new Error(`Нет темы для шаблонов: ${required.join(', ')}`);
  const shortKeys = new Set<string>();
  for (const [key, { templates, blocks, acceptsFallback }] of themes) {
    const missing = required.filter(name => !templates.has(name) && !(acceptsFallback && fallbacks.has(name)));
    if (missing.length) throw new Error(`${key}: отсутствуют шаблоны ${missing.join(', ')}`);
    for (const block of blocks) if (!block.includes('/')) shortKeys.add(block);
  }
  for (const [key, blocks] of legacyBlocks) {
    for (const name of blocks) if (shortKeys.has(name)) alias(name, key);
  }
}

export function checkMigrationHistory(previous: ExtensionManifest, next: ExtensionManifest) {
  const currentFiles = new Map(previous.files.map(file => [file.path, file.sha256]));
  const nextFiles = new Map(next.files.map(file => [file.path, file.sha256]));
  const history = new Map(previous.migrations.map(step => [step.id, currentFiles.get(step.path)]));
  for (const { id, path } of next.migrations) {
    if (history.has(id) && history.get(id) !== nextFiles.get(path)) {
      throw new Error(`Изменено содержимое существующей миграции ${id}`);
    }
  }
}
