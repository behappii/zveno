import type { FastifyReply } from 'fastify';
import { escapeHtml, composeHead } from '../../../../packages/theme-kit/src/index.ts';
import type { PublicServices } from '../../../../packages/module-kit/src/index.ts';
import type { RenderResult, TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import { renderFallback } from './fallback.ts';

const required = new Set(['cms/page', 'cms/post', 'cms/archive', 'cms/404']);
export async function renderCms(template: string, props: TemplateProps, theme: PublicServices): Promise<RenderResult> {
  const rendered = await (required.has(template) || theme.supports?.(template) === true ? theme.render(template, props) : renderFallback(props));
  return props.seo ? { ...rendered, head: composeHead(rendered.head, props.seo) } : rendered;
}

export function sendCmsHtml(reply: FastifyReply, locale: string, rendered: RenderResult, status = 200) {
  return sendCmsDocument(reply, cmsDocument(locale, rendered), status);
}

export function cmsDocument(locale: string, rendered: RenderResult) {
  return `<!doctype html><html lang="${escapeHtml(locale)}"><head>${rendered.head}</head><body>${rendered.body}</body></html>`;
}

export function sendCmsDocument(reply: FastifyReply, html: string, status = 200) {
  return reply.code(status).type('text/html; charset=utf-8').send(html);
}
