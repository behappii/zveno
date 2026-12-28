import type { FastifyInstance } from 'fastify';
import type { AuthUser } from '../../../module-kit/src/index.ts';
import type { ThemeHost } from './host.ts';

declare module 'fastify' { interface FastifyRequest { previewTheme: string | null } }
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
export function previewBanner(view: { label: string; name: string }, exitHref: string) {
  return `<aside class="zveno-theme-preview" aria-label="Предпросмотр темы">Предпросмотр темы ${escape(view.label)} · <a href="${escape(exitHref)}">Выйти из предпросмотра</a> · <a href="/admin/themes">Активировать</a></aside>`;
}
export const previewStyles = '<style>.zveno-theme-preview{position:sticky;top:0;z-index:1000;background:#0C1030;color:#FFFFFF;padding:12px 24px;font:15px/1.45 system-ui}.zveno-theme-preview a{color:#FFFFFF;text-decoration:underline}.zveno-theme-preview a:focus-visible{outline:3px solid #4CCBFF;outline-offset:3px}</style>';
export function registerThemePreview(app: FastifyInstance, deps: { host: ThemeHost; sessionUser(request: import('fastify').FastifyRequest): Promise<AuthUser | null>; secure: boolean }) {
  app.decorateRequest('previewTheme', null);
  if (deps.host.pinned) return;
  app.addHook('onRequest', async (request, reply) => {
    // Preview is a read-only page concern; mutations must not load a preview session.
    if (request.method !== 'GET' && request.method !== 'HEAD') return;
    const url = new URL(request.url, 'http://localhost');
    if (!url.searchParams.has('theme') && !request.cookies.zveno_theme_preview) return;
    const user = await deps.sessionUser(request);
    if (!user?.permissions.includes('themes.manage')) return;
    const options = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: deps.secure };
    const name = url.searchParams.has('theme') ? url.searchParams.get('theme') : request.cookies.zveno_theme_preview;
    if (name && deps.host.loaded(name)) {
      request.previewTheme = name;
      if (url.searchParams.has('theme')) reply.setCookie('zveno_theme_preview', name, options);
    } else reply.clearCookie('zveno_theme_preview', options);
  });
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.previewTheme && String(reply.getHeader('content-type')).startsWith('text/html')) reply.header('Cache-Control', 'private, no-store');
    return payload;
  });
}
