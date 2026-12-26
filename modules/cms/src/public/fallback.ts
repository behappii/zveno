import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { escapeHtml, safeUrl, type RenderResult, type TemplateProps } from '../../../../packages/theme-kit/src/index.ts';
import { renderContactForm } from '../forms/render.ts';
import { publicPath } from '../paths.ts';

const assets = new Map<string, { url: URL; type: string }>([
  ['zveno.css', { url: new URL('../../../../design/system/zveno.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['contact.css', { url: new URL('../../templates/contact.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['canvas.css', { url: new URL('../../../../packages/block-kit/src/canvas.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['tokens.css', { url: new URL('../../../../design/system/tokens.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['search.css', { url: new URL('../../templates/search.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['fallback.css', { url: new URL('./fallback.css', import.meta.url), type: 'text/css; charset=utf-8' }],
  ['fonts.css', { url: new URL('../../../../design/fonts.css', import.meta.url), type: 'text/css; charset=utf-8' }],
]);
for (const name of ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext', 'math', 'vietnamese', 'symbols']) {
  assets.set(`fonts/onest-${name}.woff2`, {
    url: new URL(`../../../../design/fonts/onest-${name}.woff2`, import.meta.url), type: 'font/woff2',
  });
}

// Exact decoded names only: no path concatenation or source-directory exposure.
export function registerCmsFallbackAssets(app: FastifyInstance): void {
  app.get('/cms-assets/*', async (request, reply) => {
    const name = (request.params as { '*': string })['*'];
    const asset = assets.get(name);
    if (!asset) return reply.callNotFound();
    const content = await readFile(asset.url);
    return reply.type(asset.type).send(name === 'zveno.css' ? content.toString('utf8').replace(/@import\s+(?:url\([^)]*\)|[^;]+)\s*;/gi, '') : content);
  });
}

export function renderFallback(props: TemplateProps): RenderResult {
  if (props.form) {
    const { values, errors, token, consent, sent } = props.form;
    return renderContactForm({
      locale: props.locale, defaultLocale: props.site.defaultLocale, token, consent, sent,
      values: values ?? { name: '', email: '', message: '' }, errors: errors ?? {},
    });
  }
  if (props.search) return renderSearchFallback(props);
  const heading = props.taxonomy?.title ?? props.entry?.title ?? (props.locale === 'ru' ? 'Материалы сайта' : 'Site content');
  const items = props.entries ?? (props.entry ? [props.entry] : []);
  const links = props.taxonomy?.items ?? items.map((entry) => ({ title: entry.title, href: publicPath(entry, props.site.defaultLocale) }));
  const cards = links.map((entry) => {
    const href = safeUrl(entry.href);
    return `<article class="zv-post-card"><h2 class="t-title-card-lg"><a class="zv-link" href="${escapeHtml(href)}">${escapeHtml(entry.title)}</a></h2></article>`;
  }).join('');
  const ru = props.locale === 'ru';
  const pagination = props.taxonomy?.pagination;
  const pageLink = (href: string | undefined, rel: string, label: string) => href
    ? `<a class="zv-link" rel="${rel}" href="${escapeHtml(safeUrl(href))}">${label}</a>` : '';
  const pages = pagination && pagination.pages > 1
    ? `<nav class="cms-fallback-nav" aria-label="${ru ? 'Страницы архива' : 'Archive pages'}">${pageLink(pagination.previous, 'prev', ru ? 'Предыдущая' : 'Previous')}<span aria-current="page">${pagination.page} / ${pagination.pages}</span>${pageLink(pagination.next, 'next', ru ? 'Следующая' : 'Next')}</nav>`
    : '';
  const alternates = props.taxonomy ? props.translations?.filter((item) => item.locale !== props.locale) ?? [] : [];
  const languages = alternates.length
    ? `<nav class="cms-fallback-nav" aria-label="${ru ? 'Язык сайта' : 'Site language'}">${alternates.map(({ locale, label, href }) => `<a class="zv-link" href="${escapeHtml(safeUrl(href))}" hreflang="${escapeHtml(locale)}" lang="${escapeHtml(locale)}">${escapeHtml(label)}</a>`).join('')}</nav>`
    : '';
  const count = pagination ? `<p>${ru ? 'Записей' : 'Posts'}: ${pagination.total}</p>` : '';
  const empty = pagination && !pagination.total ? `<p>${ru ? 'Здесь пока нет опубликованных записей.' : 'No published posts yet.'}</p>` : '';
  return {
    head: '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + `<title>${escapeHtml(heading)} · ${escapeHtml(props.site.name)}</title>`
      + '<link rel="stylesheet" href="/cms-assets/tokens.css"><link rel="stylesheet" href="/cms-assets/fonts.css"><link rel="stylesheet" href="/cms-assets/fallback.css">',
    body: `<main id="content" class="zv-site"><section class="zv-section__in"><div class="zv-section-head"><h1 class="t-h2">${escapeHtml(heading)}</h1>${count}</div>${languages}<div class="zv-grid">${cards}${empty}</div>${pages}</section></main>`,
  };
}

function renderSearchFallback(props: TemplateProps): RenderResult {
  const search = props.search!;
  const ru = props.locale === 'ru';
  const heading = ru ? 'Поиск' : 'Search';
  const action = `${props.locale === props.site.defaultLocale ? '' : `/${props.locale}`}/search`;
  const href = (page: number) => escapeHtml(`${action}?${new URLSearchParams({ q: search.q, page: String(page) })}`);
  const pages = Math.ceil(search.total / search.perPage);
  const error = props.searchError;
  const form = `<form method="get" role="search" action="${escapeHtml(action)}" class="cms-search-form"><label class="zv-field" for="search-query">${ru ? 'Поисковый запрос' : 'Search query'}<input class="zv-input" id="search-query" type="search" name="q" value="${escapeHtml(search.q)}"${error?.field === 'q' ? ' aria-invalid="true" aria-describedby="search-error"' : ''}></label><button class="zv-btn zv-btn--primary" type="submit">${ru ? 'Найти' : 'Search'}</button></form>`;
  const cards = search.items.map((item) => `<article class="zv-post-card"><h2 class="t-title-card-lg"><a class="zv-link" href="${escapeHtml(safeUrl(item.href))}">${escapeHtml(item.title)}</a></h2>${item.excerpt ? `<p>${escapeHtml(item.excerpt)}</p>` : ''}</article>`).join('');
  const emptyPage = `<p>${ru ? 'На этой странице нет результатов.' : 'No results on this page.'}</p><a class="zv-link" href="${href(1)}">${ru ? 'Первая страница' : 'First page'}</a>`;
  const results = error ? `<p id="search-error" class="cms-search-error">${escapeHtml(error.message)}</p>`
    : !search.q ? `<p>${ru ? 'Введите поисковый запрос.' : 'Enter a search query.'}</p>`
      : !search.total ? `<p>${ru ? 'Ничего не найдено.' : 'No results found.'}</p>`
        : `<p>${ru ? 'Найдено' : 'Results'}: ${search.total}</p><div class="cms-search-results">${cards || emptyPage}</div>`;
  const navigation = !error && search.total && pages > 1 ? `<nav class="cms-search-pages" aria-label="${ru ? 'Страницы поиска' : 'Search pages'}">${search.page > 1 ? `<a class="zv-link" rel="prev" href="${href(search.page - 1)}">${ru ? 'Предыдущая' : 'Previous'}</a>` : ''}<span aria-current="page">${search.page} / ${pages}</span>${search.page < pages ? `<a class="zv-link" rel="next" href="${href(search.page + 1)}">${ru ? 'Следующая' : 'Next'}</a>` : ''}</nav>` : '';
  const languages = (props.translations ?? []).filter((item) => item.locale !== props.locale).map((item) => `<a class="zv-link" href="${escapeHtml(safeUrl(item.href))}" hreflang="${escapeHtml(item.locale)}" lang="${escapeHtml(item.locale)}">${escapeHtml(item.label)}</a>`).join('');
  return {
    head: '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + `<title>${heading} · ${escapeHtml(props.site.name)}</title>`
      + '<link rel="stylesheet" href="/cms-assets/tokens.css"><link rel="stylesheet" href="/cms-assets/fonts.css"><link rel="stylesheet" href="/cms-assets/fallback.css"><link rel="stylesheet" href="/cms-assets/search.css">',
    body: `<main id="content" class="zv-site"><section class="zv-section__in cms-search" data-template="cms/search"><header class="zv-section-head"><h1 class="t-h2">${heading}</h1></header>${languages ? `<nav class="cms-fallback-nav" aria-label="${ru ? 'Язык сайта' : 'Site language'}">${languages}</nav>` : ''}${form}${results}${navigation}</section></main>`,
  };
}
