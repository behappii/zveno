import { isDeepStrictEqual } from 'node:util';
import { resolveThemeSettings, validateThemeSettings, svgBelongs, type StoredThemeSettings } from './settings.ts';
import type { MediaServices, MediaUsage } from '../../../module-kit/src/index.ts';
import type { Storage } from '../storage/storage.ts';
import { previewBanner, previewStyles } from './preview.ts';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ApiError, type PublicThemes, type PublicServices } from '../../../module-kit/src/index.ts';
import { logFields } from '../../../module-kit/src/logging.ts';
import type { ThemeSettingsValues, TemplateProps } from '../../../theme-kit/src/index.ts';
import { KeyLock } from '../auth/key-lock.ts';
import { loadTheme, type LoadedTheme } from '../theme-loader.ts';
import { extractThemeArchive } from './archive.ts';
import { assertInstalledThemes, prepareDefaultTheme } from './bootstrap.ts';
import type { ThemeRecord, ThemeStore } from './store.ts';

type ReportTheme = (target: Pick<ThemeRecord, 'name' | 'version'>) => void;

// Manifest keys cannot start with "$". Keep just the field names so ordinary
// upgrades can still release removed logos while a pinned version can return.
function pinFields(raw: unknown) {
  const keys = (raw as { $pinned?: unknown } | null)?.$pinned;
  return new Set<string>(Array.isArray(keys)
    ? keys.filter(key => typeof key === 'string' && /^[a-z][a-zA-Z0-9]{0,31}$/.test(key)) : []);
}

export type ThemeView = { name: string; version: string; label: string; description: string; accent: string | null; installedAt: string; active: boolean; error: string | null };
type HostDeps = { root: string; fixed?: LoadedTheme; devDefault?: LoadedTheme; builtinDir?: string; store: ThemeStore; requiredTemplates: readonly string[]; log: { error(obj: object): void }; now?: () => Date; media?: MediaServices; storage?: Storage; siteName?: string; site?: { name: string; locales: readonly string[]; defaultLocale: string }; invalidateHtmlCache?: () => void };
function defaults(theme: LoadedTheme): ThemeSettingsValues {
  return Object.fromEntries(Object.entries(theme.manifest.settings).map(([key, field]) => [key,
    field.type === 'color' ? field.default : { ...field.default, src: `${theme.assetBase}/${field.default.src}`, alt: theme.manifest.label },
  ]));
}
export class ThemeHost {
  private readonly deps: HostDeps;
  private readonly lock = new KeyLock();
  private readonly renderers = new Map<string, LoadedTheme>();
  private readonly errors = new Map<string, string>();
  private settingsRevision = 0;
  private readonly settingsCache = new Map<string, ThemeSettingsValues>();
  private readonly runtimeDirectories = new Set<string>();
  private cleanupTimer: ReturnType<typeof setInterval> | undefined;
  private fixedRecord?: ThemeRecord;
  private current: LoadedTheme | null = null;
  constructor(deps: HostDeps) { this.deps = deps; }
  async init() {
    await this.lock.run('themes', async () => {
      const fixed = this.deps.fixed;
      if (fixed) {
        await this.probe(fixed);
        this.current = fixed;
        this.renderers.set(fixed.name, fixed);
        this.fixedRecord = { name: fixed.name, version: fixed.version, manifest: fixed.manifest, installedAt: this.now() };
      } else {
        await this.initManaged();
      }
      for (const record of await this.records()) await this.clearPendingLogo(record.name);
      this.cleanupTimer = setInterval(() => { void this.expirePendingLogos().catch(() => this.deps.log.error(logFields('theme_pending_logo_cleanup_failed'))); }, 3_600_000);
      this.cleanupTimer.unref();
    });
  }
  private async initManaged() {
    const { root, builtinDir, store } = this.deps;
    await rm(join(root, '.runtime'), { recursive: true, force: true });
    let records = await store.list();
    const chosen = await store.getSetting('theme.active') as { name?: string } | null;
    if (builtinDir) {
      await assertInstalledThemes(root, records);
      if (chosen?.name && !records.some(({ name }) => name === chosen.name)) {
        throw new Error(`Активная тема ${chosen.name} отсутствует в реестре. Восстановите базу и каталог тем из одной резервной копии.`);
      }
    }
    if (!records.length) {
      const manifest = builtinDir
        ? await prepareDefaultTheme(root, builtinDir, (theme) => this.probe(theme))
        : await this.loadLocalDefault();
      const record = { name: manifest.name, version: manifest.version, manifest, installedAt: this.now() };
      await store.upsert(record);
      records = [record];
    }
    for (const record of records) {
      try {
        const local = this.deps.devDefault;
        const theme = local && record.name === local.name && record.version === local.version
          && isDeepStrictEqual(record.manifest.settings, local.manifest.settings)
          ? local : await loadTheme(record.name, record.version, this.deps.root, randomUUID());
        if (theme.runtimeDir) this.runtimeDirectories.add(theme.runtimeDir);
        await this.probe(theme);
        this.renderers.set(record.name, theme);
      } catch (error) {
        if (builtinDir && chosen?.name === record.name) {
          throw new Error(`Не удалось загрузить активную тему ${record.name}@${record.version}`, { cause: error });
        }
        this.errors.set(record.name, 'Не удалось загрузить тему');
        this.deps.log.error(logFields('theme_load_failed', { theme: record.name, version: record.version }));
      }
    }
    this.current = (chosen?.name ? this.renderers.get(chosen.name) : undefined) ?? this.renderers.get('default') ?? null;
    if (!this.current) throw new Error('Нет рабочей темы: соберите default командой bun run theme:build');
    if (chosen?.name !== this.current.name) await this.deps.store.setSetting('theme.active', { name: this.current.name });
  }
  private async records() {
    return this.fixedRecord ? [this.fixedRecord] : this.deps.store.list();
  }
  get pinned() { return !!this.deps.fixed; }
  assertMutable() {
    if (this.pinned) throw new ApiError(403, 'forbidden', 'Темой управляет оператор');
  }
  private async loadLocalDefault() {
    const theme = await loadTheme('default', undefined, this.deps.root);
    await this.probe(theme);
    return theme.manifest;
  }
  private now() { return this.deps.now?.() ?? new Date(); }
  private async probe(theme: LoadedTheme) {
    const missing = this.deps.requiredTemplates.filter((key) => !theme.manifest.templates.includes(key));
    if (missing.length) throw new Error(`В теме отсутствуют шаблоны: ${missing.join(', ')}`);
    const site = this.deps.site ?? { name: this.deps.siteName ?? 'Zveno', locales: [], defaultLocale: '' };
    for (const template of this.deps.requiredTemplates) {
      const props: TemplateProps = {
        entry: null, site, settings: {}, themeSettings: defaults(theme),
        locale: site.defaultLocale, assetBase: theme.assetBase, translations: [],
      };
      if (template === 'cms/archive') {
        if (theme.manifest.archiveMode === 'paged') {
          props.archive = { items: [], pagination: { page: 1, perPage: 20, pages: 1, total: 0 } };
        } else {
          props.entries = [];
        }
      } else if (!template.endsWith('/404')) {
        props.entry = {
          id: 1, type: template.split('/').at(-1)!, locale: site.defaultLocale, translationGroup: 'probe',
          slug: 'probe', title: 'Проверка темы', data: {}, status: 'published', blocks: [],
        };
      }
      const result = await theme.render(template, props);
      if (!result || typeof result.head !== 'string' || typeof result.body !== 'string') throw new Error('Тема вернула неверный результат рендера');
    }
  }

  private view(record: ThemeRecord): ThemeView {
    const accent = record.manifest.settings.accent;
    return { name: record.name, version: record.version, label: record.manifest.label, description: record.manifest.description,
      accent: accent?.type === 'color' ? accent.default : null, installedAt: record.installedAt.toISOString(),
      active: this.current?.name === record.name, error: this.errors.get(record.name) ?? null };
  }
  async list() { return (await this.records()).map((record) => this.view(record)); }
  active() { if (!this.current) throw new Error('ThemeHost не инициализирован'); return this.current; }
  loaded(name: string) { return this.renderers.get(name) ?? null; }
  async install(buffer: Buffer, report?: ReportTheme) {
    this.assertMutable();
    return this.lock.run('themes', async () => {
      const staging = join(this.deps.root, `.staging-${randomUUID()}`);
      let destination: string | undefined;
      let committed = false;
      let candidate: LoadedTheme | undefined;
      try {
        const manifest = await extractThemeArchive(buffer, staging);
        report?.(manifest);
        const old = await this.deps.store.get(manifest.name);
        if (old?.version === manifest.version) throw new ApiError(409, 'conflict', `Версия ${manifest.version} уже установлена, поднимите номер версии`);
        const missing = this.deps.requiredTemplates.filter((key) => !manifest.templates.includes(key));
        if (missing.length) throw new Error(`В теме отсутствуют шаблоны: ${missing.join(', ')}`);
        destination = join(this.deps.root, manifest.name, manifest.version);
        await mkdir(join(this.deps.root, manifest.name), { recursive: true });
        await rm(destination, { recursive: true, force: true });
        await rename(staging, destination);
        const theme = await loadTheme(manifest.name, manifest.version, this.deps.root, randomUUID());
        candidate = theme;
        if (theme.runtimeDir) this.runtimeDirectories.add(theme.runtimeDir);
        await this.probe(theme);
        const record = { name: manifest.name, version: manifest.version, manifest, installedAt: this.now() };
        await this.deps.store.upsert(record);
        committed = true;
        this.settingsRevision++; this.settingsCache.delete(manifest.name);
        this.renderers.set(manifest.name, theme);
        this.errors.delete(manifest.name);
        if (this.current?.name === manifest.name) this.current = theme;
        this.deps.invalidateHtmlCache?.();
        if (old) {
          try { await rm(join(this.deps.root, old.name, old.version), { recursive: true, force: true }); }
          catch { this.deps.log.error(logFields('theme_version_cleanup_failed', { theme: old.name, version: old.version })); }
        }
        return this.view(record);
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(400, 'validation_failed', `Не удалось установить тему: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await rm(staging, { recursive: true, force: true });
        if (destination && !committed) await rm(destination, { recursive: true, force: true });
        if (candidate?.runtimeDir && !committed) {
          await rm(candidate.runtimeDir, { recursive: true, force: true });
          this.runtimeDirectories.delete(candidate.runtimeDir);
        }
      }
    });
  }
  async activate(name: string) {
    this.assertMutable();
    await this.lock.run('themes', async () => {
      const theme = this.loaded(name);
      if (!theme) throw new ApiError(404, 'not_found', 'Рабочая тема не найдена');
      try { await this.probe(theme); }
      catch { throw new ApiError(400, 'validation_failed', 'Тема не прошла проверку рендера'); }
      await this.deps.store.setSetting('theme.active', { name });
      this.settingsRevision++; this.settingsCache.delete(name);
      this.current = theme;
      this.deps.invalidateHtmlCache?.();
    });
  }
  async remove(name: string, report?: ReportTheme) {
    this.assertMutable();
    await this.lock.run('themes', async () => {
      const record = await this.deps.store.get(name);
      if (!record) throw new ApiError(404, 'not_found', 'Тема не найдена');
      report?.(record);
      if (this.current?.name === name) throw new ApiError(409, 'conflict', 'Активную тему удалить нельзя');
      await this.clearPendingLogo(name);
      await this.cleanupLogos(await this.deps.store.getSetting(`theme.settings.${name}`), {});
      await rm(join(this.deps.root, name), { recursive: true, force: true });
      await this.deps.store.remove(name);
      this.settingsRevision++; this.settingsCache.delete(name);
      this.renderers.delete(name);
      this.errors.delete(name);
      this.deps.invalidateHtmlCache?.();
      await this.deps.store.deleteSetting(`theme.settings.${name}`);
    });
  }
  private media(): MediaServices {
    return this.deps.media ?? { exists: async () => new Set(), resolve: async () => new Map() };
  }
  private async resolved(theme: LoadedTheme) {
    const cached = this.settingsCache.get(theme.name);
    if (cached) return cached;
    const revision = this.settingsRevision;
    const values = await resolveThemeSettings(theme.manifest, await this.deps.store.getSetting(`theme.settings.${theme.name}`), {
      assetBase: theme.assetBase, siteName: this.deps.siteName ?? theme.manifest.label,
      media: this.media(), svgUrl: (key) => this.deps.storage?.publicUrl(key) ?? `/media/${key}`,
    });
    if (revision === this.settingsRevision && this.loaded(theme.name) === theme) this.settingsCache.set(theme.name, values);
    return values;
  }
  async getSettings(name: string) {
    const theme = this.loaded(name);
    if (!theme) throw new ApiError(404, 'not_found', 'Тема не найдена');
    const raw = await this.deps.store.getSetting(`theme.settings.${name}`);
    const resolved = await this.resolved(theme);
    const values: StoredThemeSettings = {};
    for (const [key, field] of Object.entries(theme.manifest.settings)) {
      if (field.type === 'color') values[key] = resolved[key] as string;
      else {
        const stored = raw && typeof raw === 'object' ? (raw as StoredThemeSettings)[key] : null;
        try { values[key] = (await validateThemeSettings(theme.manifest, { [key]: stored ?? null }, { mediaExists: async (id) => (await this.media().exists([id])).has(id), svgBelongs }))[key]; }
        catch { values[key] = null; }
      }
    }
    return { fields: theme.manifest.settings, values, resolved };
  }
  async saveSettings(name: string, input: unknown) {
    return this.lock.run('themes', async () => {
      const theme = this.loaded(name);
      if (!theme) throw new ApiError(404, 'not_found', 'Тема не найдена');
      const values = await validateThemeSettings(theme.manifest, input, {
        mediaExists: async (id) => (await this.media().exists([id])).has(id), svgBelongs,
      });
      // Нельзя привязать несуществующий SVG, даже если префикс ключа верен.
      for (const value of Object.values(values)) {
        if (value && typeof value === 'object' && value.kind === 'svg' && this.deps.storage) {
          try { const stream = await this.deps.storage.get(value.key); stream.destroy(); }
          catch { throw new ApiError(400, 'validation_failed', 'SVG-логотип не найден'); }
        }
      }
      const old = await this.deps.store.getSetting(`theme.settings.${name}`) as StoredThemeSettings | null;
      const pinned = pinFields(old);
      const keep = new Set(pinned);
      if (this.pinned) {
        const installed = (await this.deps.store.get(name))?.manifest.settings ?? {};
        for (const key of Object.keys(installed)) keep.add(key);
      }
      // Versions share a settings key. Keep fields unavailable in the current form.
      for (const key of keep) {
        if (!old || !Object.hasOwn(old, key)) continue;
        const value = old[key];
        if (!Object.hasOwn(values, key)) values[key] = value;
        else if (value !== null && (typeof value === 'string') !== (theme.manifest.settings[key].type === 'color')) {
          throw new ApiError(409, 'conflict', 'В другой версии темы это поле имеет другой тип.');
        }
      }
      if (this.pinned) {
        // A later ZIP may drop shared fields, including unchanged values inherited from an older site.
        for (const key of Object.keys(theme.manifest.settings)) if (Object.hasOwn(values, key)) pinned.add(key);
      }
      const mediaIds = Object.values(values).flatMap(value =>
        value && typeof value === 'object' && value.kind === 'media' ? [value.id] : []);
      const saved = pinned.size ? { ...values, $pinned: [...pinned] } : values;
      await this.deps.store.setSetting(`theme.settings.${name}`, saved, mediaIds);
      this.settingsRevision++; this.settingsCache.delete(name);
      this.deps.invalidateHtmlCache?.();
      await this.cleanupLogos(old, values);
      await this.clearPendingLogo(name, values);
      return this.getSettings(name);
    });
  }
  async registerPendingLogo(name: string, key: string) {
    await this.lock.run('themes', async () => {
      if (!this.loaded(name)) throw new ApiError(404, 'not_found', 'Тема не найдена');
      await this.clearPendingLogo(name);
      await this.deps.store.setSetting(`theme.upload.${name}`, { key, createdAt: this.now().toISOString() });
    });
  }
  private async clearPendingLogo(name: string, retained?: StoredThemeSettings) {
    const pending = await this.deps.store.getSetting(`theme.upload.${name}`) as { key?: string } | null;
    if (!pending?.key) return;
    const keep = retained && Object.values(retained).some((value) => value && typeof value === 'object' && value.kind === 'svg' && value.key === pending.key);
    if (!keep) await this.deps.storage?.delete(pending.key);
    await this.deps.store.deleteSetting(`theme.upload.${name}`);
  }
  async expirePendingLogos() {
    await this.lock.run('themes', async () => {
      for (const record of await this.records()) {
        const pending = await this.deps.store.getSetting(`theme.upload.${record.name}`) as { createdAt?: string } | null;
        if (pending?.createdAt && this.now().getTime() - new Date(pending.createdAt).getTime() >= 86_400_000) await this.clearPendingLogo(record.name);
      }
    });
  }
  async close() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    for (const dir of this.runtimeDirectories) await rm(dir, { recursive: true, force: true });
  }
  private async cleanupLogos(old: unknown, values: unknown) {
    const keys = (data: unknown) => Object.values(data && typeof data === 'object' ? data : {}).flatMap((value: unknown) => {
      if (!value || typeof value !== 'object') return [];
      const logo = value as { kind?: string; key?: unknown };
      return logo.kind === 'svg' && typeof logo.key === 'string' ? [logo.key] : [];
    });
    const retained = new Set(keys(values));
    for (const key of keys(old)) if (!retained.has(key)) {
      try { await this.deps.storage?.delete(key); }
      catch { this.deps.log.error(logFields('theme_logo_cleanup_failed')); }
    }
  }
  async mediaUsage(id: number, transaction?: unknown): Promise<MediaUsage[]> {
    const store = transaction && this.deps.store.forTransaction
      ? this.deps.store.forTransaction(transaction) : this.deps.store;
    const used: MediaUsage[] = [];
    // Pinned bundles need not be present in the registry. Read all saved settings
    // through the deletion transaction, including inactive pins.
    const records = new Map((await store.list()).map(record => [record.name, record]));
    for (const [name, raw] of await store.listThemeSettings()) {
      if (!raw || typeof raw !== 'object') continue;
      const registered = records.get(name);
      const visible = this.fixedRecord ? (this.fixedRecord.name === name ? this.fixedRecord : null) : registered;
      const pinned = pinFields(raw);
      const keys = Object.entries(raw).filter(([, value]) => value?.kind === 'media' && value.id === id).map(([key]) => key);
      const editable = keys.some(key => visible?.manifest.settings[key]?.type === 'logo');
      if (editable || keys.some(key => !registered || registered.manifest.settings[key]?.type === 'logo' || pinned.has(key))) {
        const label = `Логотип темы ${visible?.manifest.label ?? registered?.manifest.label ?? name}`;
        used.push(editable ? { label, href: '/admin/themes' } : { label });
      }
    }
    return used;
  }
  publicThemes(): PublicThemes {
    return { forRequest: async (request) => {
      const theme = (request.previewTheme ? this.loaded(request.previewTheme) : null) ?? this.active();
      const themeSettings = await this.resolved(theme);
      const services: PublicServices = {
        assetBase: theme.assetBase,
        archiveMode: theme.manifest.archiveMode,
        supports: (template) => theme.manifest.templates.includes(template),
        render: async (template, props) => {
          const result = await theme.render(template, { ...(props as TemplateProps), themeSettings });
          if (!request.previewTheme) return result;
          const url = new URL(request.url, 'http://localhost');
          url.searchParams.set('theme', '');
          return {
            head: result.head + previewStyles,
            body: previewBanner({ name: theme.name, label: theme.manifest.label }, url.pathname + url.search) + result.body,
          };
        },
      };
      return services;
    } };
  }
}
