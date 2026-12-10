import { writable } from 'svelte/store';

export type AppLocation = { pathname: string; search: string };

const inBrowser = typeof window !== 'undefined';
const read = (): AppLocation => ({
  pathname: window.location.pathname,
  search: window.location.search,
});

export const location = writable<AppLocation>(inBrowser ? read() : { pathname: '/admin', search: '' });

type NavigationGuard = (href: string) => boolean;
let guard: NavigationGuard | null = null;

// Охранник спрашивается перед переходом внутри админки; false оставляет пользователя на месте.
export function setNavigationGuard(next: NavigationGuard | null) {
  guard = next;
}

export function allowNavigation(href: string, current: NavigationGuard | null): boolean {
  return current ? current(href) : true;
}

// Только спрашивает охранника, не снимая его: если уход не состоялся, охранник продолжает работать.
export function canLeave(href: string): boolean {
  return allowNavigation(href, guard);
}

// Куда вернуть адресную строку после перехода по истории: null, если уход разрешён.
export function historyRestore(allowed: boolean, previous: string): string | null {
  return allowed ? null : previous;
}

const hrefOf = (place: AppLocation) => place.pathname + place.search;
let currentHref = inBrowser ? hrefOf(read()) : '';

function go(href: string, options: { replace?: boolean }) {
  if (options.replace) window.history.replaceState(null, '', href);
  else window.history.pushState(null, '', href);
  location.set(read());
  currentHref = hrefOf(read());
}

// Переход без вопроса: только для случаев, когда уход уже подтверждён и состоялся (например, выход из системы).
export function navigateUnguarded(href: string, options: { replace?: boolean } = {}) {
  go(href, options);
}

if (inBrowser) {
  window.addEventListener('popstate', () => {
    const next = read();
    const restore = historyRestore(allowNavigation(hrefOf(next), guard), currentHref);
    if (restore !== null) {
      window.history.pushState(null, '', restore);
      return;
    }
    location.set(next);
    currentHref = hrefOf(next);
  });
}

export function navigate(href: string, options: { replace?: boolean } = {}) {
  if (!allowNavigation(href, guard)) return;
  go(href, options);
}

// Действие Svelte для внутренних ссылок: <a href="/admin/…" use:link>.
// Клик с модификатором или средней кнопкой остаётся за браузером.
export function link(node: HTMLAnchorElement) {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = node.getAttribute('href');
    if (!href || !href.startsWith('/admin') || node.target === '_blank') return;
    event.preventDefault();
    if (!allowNavigation(href, guard)) return;
    go(href, {});
  };
  node.addEventListener('click', onClick);
  return {
    destroy() {
      node.removeEventListener('click', onClick);
    },
  };
}
