import { derived, get, readonly } from 'svelte/store';
import type { AdminMenuItem } from '@zveno/module-kit';
import { checkAdminDefinition } from '@zveno/module-kit/registry';
import { ApiFailure, type ApiClient } from './api.ts';
import { api, can, canLeave, link, location, navigate, navigateUnguarded, session, setNavigationGuard } from './host.ts';
import { menuGroup, pagePermission } from './router.ts';

type RuntimePage = { path: string; standalone?: boolean; permission?: string };
export type RuntimeAdmin = {
  generation: string;
  locale: string;
  modules: {
    name: string;
    label: string;
    entry: string;
    menu: AdminMenuItem[];
    pages: RuntimePage[];
  }[];
};

export type ExtensionPage = {
  pattern: string;
  page: string;
  locale: string;
  generation: string;
  entry: string;
  standalone?: boolean;
  permission?: string;
};

export type AdminRegistry = {
  menuGroups: ReturnType<typeof menuGroup>[];
  pages: ExtensionPage[];
};

const entryPattern = /^\/_extensions\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/[a-f0-9]{64}\/admin\/index\.js$/;

function checkEntry(entry: string, generation: string) {
  const match = typeof entry === 'string' && entryPattern.exec(entry);
  if (!match || match[1] !== generation) {
    throw new Error('Invalid admin entry');
  }
}

export async function loadAdminRegistry(client: ApiClient): Promise<AdminRegistry | null> {
  const { generation } = client;
  if (!generation) return null;
  const data = await client.get<RuntimeAdmin>('/api/extensions/runtime');
  if (data.generation !== generation) throw new ApiFailure(409, 'stale_generation', 'Состав сайта изменился.');
  if (typeof data.locale !== 'string' || !data.locale || !Array.isArray(data.modules)) throw new Error('Invalid registry');
  const registry: AdminRegistry = { pages: [], menuGroups: [] };
  const names = new Set<string>();
  for (const { name, label, entry, menu, pages } of data.modules) {
    checkEntry(entry, generation);
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(name) || names.has(name)) {
      throw new Error('Invalid admin module');
    }
    names.add(name);
    checkAdminDefinition(name, { group: { label }, menu, pages });
    registry.menuGroups.push(menuGroup(name, label, menu));
    for (const page of pages) {
      if (page.permission !== undefined && (typeof page.permission !== 'string' || !page.permission)) {
        throw new Error('Invalid admin page');
      }
      registry.pages.push({
        generation, entry, locale: data.locale, page: page.path, pattern: `/${name}/${page.path}`,
        standalone: page.standalone, permission: page.permission ?? pagePermission(page.path, menu),
      });
    }
  }
  return registry;
}

// В пакете нет собственного роутера, клиента API или доступа к CSRF из сессии.
const services = {
  api, ApiFailure, can, canLeave, link, location: readonly(location), navigate, navigateUnguarded,
  session: derived(session, value => value ? { user: value.user } : null),
};

export type AdminContext = typeof services & {
  version: '0.1.0';
  locale: string;
  page: string;
  params: Record<string, string>;
  signal: AbortSignal;
  setNavigationGuard: typeof setNavigationGuard;
};

type Load = (url: string) => Promise<{ mount?: (target: HTMLElement, context: AdminContext) => unknown }>;

function checkPermission(page: ExtensionPage) {
  const user = get(session)?.user;
  if (!user || (page.permission && !can(user, page.permission))) {
    throw new ApiFailure(403, 'forbidden', 'Доступ запрещён.');
  }
}

export async function mountExtension(
  target: HTMLElement, page: ExtensionPage, params: Record<string, string>, signal: AbortSignal,
  load: Load = url => import(/* @vite-ignore */ url),
): Promise<void> {
  checkEntry(page.entry, page.generation);
  if (signal.aborted) return;
  checkPermission(page);
  const bundle = await load(page.entry);
  if (signal.aborted) return;
  checkPermission(page);
  if (typeof bundle.mount !== 'function') throw new Error('Missing admin mount');
  signal.addEventListener('abort', () => setNavigationGuard(null), { once: true });
  const dispose = await bundle.mount(target, {
    ...services, signal, version: '0.1.0', locale: page.locale, page: page.page, params,
    setNavigationGuard: guard => {
      if (!signal.aborted) setNavigationGuard(guard);
    },
  });
  if (typeof dispose !== 'function') throw new Error('Missing admin disposer');
  // Между началом загрузки и mount пользователь мог уже открыть другой раздел.
  if (signal.aborted) await dispose();
  else signal.addEventListener('abort', () => { void dispose(); }, { once: true });
}
