const base = '/admin';

type MenuItem = { label: string; path: string; permission?: string };

export function menuGroup(module: string, label: string, menu: readonly MenuItem[]) {
  return {
    module, label,
    items: menu.map(item => ({
      label: item.label,
      href: `${base}/${module}/${item.path}`,
      permission: item.permission ?? null,
    })),
  };
}

export function pagePermission(path: string, menu: readonly MenuItem[]): string | undefined {
  let parent: MenuItem | undefined;
  for (const item of menu) {
    if (path !== item.path && !path.startsWith(item.path + '/')) continue;
    if (!parent || item.path.length > parent.path.length) parent = item;
  }
  return parent?.permission;
}

export function adminPath(pathname: string): string {
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return pathname;
  const rest = pathname.slice(base.length).replace(/\/+$/, '');
  return rest === '' ? '/' : rest;
}

function segments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

export function matchRoute<T extends { pattern: string }>(
  routes: readonly T[],
  path: string,
): { route: T; params: Record<string, string> } | null {
  const parts = segments(path);
  let best: { route: T; params: Record<string, string>; exact: number } | null = null;

  for (const route of routes) {
    const pattern = segments(route.pattern);
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let exact = 0;
    let matched = true;
    for (let index = 0; index < pattern.length; index++) {
      const expected = pattern[index];
      const actual = parts[index];
      if (expected.startsWith(':')) {
        try {
          params[expected.slice(1)] = decodeURIComponent(actual);
        } catch {
          matched = false;
        }
      } else if (expected === actual) {
        exact++;
      } else {
        matched = false;
      }
      if (!matched) break;
    }
    if (matched && (!best || exact > best.exact)) best = { route, params, exact };
  }
  return best ? { route: best.route, params: best.params } : null;
}

// После входа возвращаем только на внутренние страницы админки.
// Адрес разбирает парсер URL: так точки и слэши в закодированном виде
// не обходят проверку, а результат — нормализованные путь и запрос.
export function safeReturnPath(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return null;
  if (value.includes('\\') || /%5c/i.test(value)) return null;

  const origin = 'http://zveno.invalid';
  let url: URL;
  let decoded: string;
  try {
    url = new URL(value, origin);
    decoded = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  if (!url.pathname.startsWith(`${base}/`)) return null;
  if (decoded.includes('\\') || decoded.split('/').includes('..')) return null;

  const inner = adminPath(url.pathname);
  if (inner === '/' || inner === '/login') return null;
  return url.pathname + url.search;
}
