<script lang="ts">
  import { safeUrl, type TemplateProps } from '@zveno/theme-kit';
  export let props: TemplateProps;
  $: ru = props.locale === 'ru';
  $: action = `${props.locale === props.site.defaultLocale ? '' : `/${props.locale}`}/search`;
  $: search = props.search;
  $: pages = search ? Math.ceil(search.total / search.perPage) : 0;
  const pageHref = (q: string, page: number) => `${action}?${new URLSearchParams({ q, page: String(page) })}`;
</script>

<svelte:head><link rel="stylesheet" href={`${props.moduleAssetBase ?? props.assetBase}/search.css`} /></svelte:head>

{#if search}
  <section class="zv-section__in cms-search" data-template="cms/search">
    <header class="zv-section-head"><h1 class="t-h2">{ru ? 'Поиск' : 'Search'}</h1></header>
    <form method="get" role="search" action={action} class="cms-search-form">
      <label class="zv-field" for="search-query">{ru ? 'Поисковый запрос' : 'Search query'}
        <input class="zv-input" id="search-query" type="search" name="q" value={search.q}
          aria-invalid={props.searchError?.field === 'q' ? 'true' : undefined}
          aria-describedby={props.searchError?.field === 'q' ? 'search-error' : undefined} />
      </label>
      <button class="zv-btn zv-btn--primary" type="submit">{ru ? 'Найти' : 'Search'}</button>
    </form>
    {#if props.searchError}
      <p id="search-error" class="cms-search-error">{props.searchError.message}</p>
    {:else if !search.q}
      <p>{ru ? 'Введите поисковый запрос.' : 'Enter a search query.'}</p>
    {:else if !search.total}
      <p>{ru ? 'Ничего не найдено.' : 'No results found.'}</p>
    {:else}
      <p>{ru ? 'Найдено' : 'Results'}: {search.total}</p>
      <div class="cms-search-results">
        {#each search.items as item (item.href)}
          <article class="zv-post-card">
            <h2 class="t-title-card-lg"><a class="zv-link" href={safeUrl(item.href)}>{item.title}</a></h2>
            {#if item.excerpt}<p>{item.excerpt}</p>{/if}
          </article>
        {:else}
          <p>{ru ? 'На этой странице нет результатов.' : 'No results on this page.'}</p>
          <a class="zv-link" href={pageHref(search.q, 1)}>{ru ? 'Первая страница' : 'First page'}</a>
        {/each}
      </div>
      {#if pages > 1}
        <nav class="cms-search-pages" aria-label={ru ? 'Страницы поиска' : 'Search pages'}>
          {#if search.page > 1}<a class="zv-link" rel="prev" href={pageHref(search.q, search.page - 1)}>{ru ? 'Предыдущая' : 'Previous'}</a>{/if}
          <span aria-current="page">{search.page} / {pages}</span>
          {#if search.page < pages}<a class="zv-link" rel="next" href={pageHref(search.q, search.page + 1)}>{ru ? 'Следующая' : 'Next'}</a>{/if}
        </nav>
      {/if}
    {/if}
  </section>
{/if}
