import { MemorySettingsStore } from '../../packages/kernel/src/settings/store.ts';
import { MemoryThemeStore } from '../../packages/kernel/src/themes/store.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryMediaStore } from '../../packages/kernel/src/media/store.ts';
import type { Storage } from '../../packages/kernel/src/storage/storage.ts';
import { DiskStorage } from '../../packages/kernel/src/storage/disk.ts';
import { hashPassword } from '../../packages/kernel/src/auth/passwords.ts';
import { MemoryAuthStore } from '../../packages/kernel/src/auth/store.ts';
import { createApp, type AppEnv, type CreateAppOptions } from '../../packages/kernel/src/index.ts';
import type { ModuleDefinition } from '../../packages/module-kit/src/index.ts';
import { siteConfig } from '../../site.config.ts';

const tempDirs = new Set<string>();
process.once('exit', () => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

export const origin = 'http://127.0.0.1:3000';
export const password = 'correct horse battery';

let passwordHash: Promise<string> | undefined;

export async function createTestApp(
  options: {
    locales?: readonly string[];
    themesRoot?: string;
    themes?: CreateAppOptions['themes'] & { store: MemoryThemeStore };
    authStore?: MemoryAuthStore;
    public?: CreateAppOptions['public'];
    themeMaxBytes?: number;
    modules?: readonly ModuleDefinition[];
    runtime?: CreateAppOptions['runtime'];
    now?: () => Date;
    env?: Partial<AppEnv>;
    logger?: CreateAppOptions['logger'];
    requestRateLimitStore?: CreateAppOptions['requestRateLimitStore'];
    mediaMaxBytes?: number;
    realtimeConnectionQuota?: number;
    uploadsDir?: string;
    wrapStorage?: (storage: Storage) => Storage;
  } = {},
) {
  passwordHash ??= hashPassword(password);
  const hash = await passwordHash;
  const store = options.authStore ?? new MemoryAuthStore();
  if (!options.authStore) store.users.push(
    { id: 1, email: 'admin@zveno.local', passwordHash: hash, role: 'admin' },
    { id: 2, email: 'editor@zveno.local', passwordHash: hash, role: 'editor' },
    { id: 3, email: 'author@zveno.local', passwordHash: hash, role: 'author' },
    { id: 4, email: 'author2@zveno.local', passwordHash: hash, role: 'author' },
    { id: 5, email: 'nopass@zveno.local', passwordHash: null, role: 'author' },
  );
  const mediaStore = new MemoryMediaStore();
  // Каталог создаётся хранилищем при первой записи; убирается при закрытии
  // приложения или при выходе процесса.
  const ownDir = options.uploadsDir ? null : join(tmpdir(), `zveno-uploads-${randomUUID()}`);
  if (ownDir) tempDirs.add(ownDir);
  const storage = new DiskStorage(options.uploadsDir ?? ownDir!);
  const { app } = await createApp(
    { ...siteConfig, locales: options.locales ?? siteConfig.locales, modules: options.modules ?? siteConfig.modules.map((module) => ({
      ...module,
      // Default auth/media/theme fixtures have no content DB. Tests of public
      // dispatch supply their own module; production keeps the real CMS hook.
      public: undefined,
    })) },
    {
      runtime: options.runtime,
      realtimeConnectionQuota: options.realtimeConnectionQuota,
      public: options.public,
      themes: options.themes ?? (options.themesRoot ? { root: options.themesRoot, store: new MemoryThemeStore(), maxBytes: options.themeMaxBytes } : undefined),
      authStore: store,
      settingsStore: new MemorySettingsStore(),
      logger: options.logger ?? false,
      requestRateLimitStore: options.requestRateLimitStore,
      now: options.now,
      mediaStore,
      storage: options.wrapStorage ? options.wrapStorage(storage) : storage,
      mediaMaxBytes: options.mediaMaxBytes ?? 200 * 1024,
      env: { publicOrigin: origin, trustProxy: false, production: false, ...options.env },
    },
  );

  if (ownDir) {
    app.addHook('onClose', async () => {
      await rm(ownDir, { recursive: true, force: true });
      tempDirs.delete(ownDir);
    });
  }

  async function login(email: string, ip = '127.0.0.1') {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin },
      remoteAddress: ip,
      payload: { email, password },
    });
    assert.equal(response.statusCode, 200, response.body);
    const cookie = response.cookies.find((item) => item.name === 'zveno_session');
    assert.ok(cookie, 'session cookie');
    const body = response.json() as { user: { id: number; role: string; permissions: string[] }; csrfToken: string };
    return {
      token: cookie.value,
      user: body.user,
      headers: {
        origin,
        cookie: `zveno_session=${cookie.value}`,
        'x-csrf-token': body.csrfToken,
      },
    };
  }

  return { app, store, mediaStore, storage, password, login };
}
