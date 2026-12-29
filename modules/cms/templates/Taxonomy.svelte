<script lang="ts">
  import { formatDate, safeUrl, type TemplateProps } from '@zveno/theme-kit';
  export let props: TemplateProps;
  $: ru = props.locale === 'ru';
</script>

<svelte:head>
  <link rel="stylesheet" href={`${props.moduleAssetBase ?? props.assetBase}/taxonomy.css`} />
</svelte:head>

{#if props.taxonomy}
  {@const { title, items, pagination } = props.taxonomy}
  <section class="zv-section__in taxonomy-archive" data-template="cms/taxonomy">
    <header class="zv-section-head">
      <h1 class="t-h2">{title}</h1>
      <p>{ru ? 'Записей' : 'Posts'}: {pagination.total}</p>
    </header>
    <div class="zv-grid zv-grid--wide">
      {#each items as item (item.href)}
        <article class="zv-post-card">
          {#if item.publishedAt}
            <div class="zv-meta"><time datetime={new Date(item.publishedAt).toISOString()}>{formatDate(item.publishedAt, props.locale)}</time></div>
          {/if}
          <h2 class="t-title-card-lg"><a class="zv-link" href={safeUrl(item.href)}>{item.title}</a></h2>
        </article>
      {:else}
        <p>{ru ? 'Здесь пока нет опубликованных записей.' : 'No published posts yet.'}</p>
      {/each}
    </div>
    {#if pagination.pages > 1}
      <nav class="taxonomy-pages" aria-label={ru ? 'Страницы архива' : 'Archive pages'}>
        {#if pagination.previous}<a class="zv-link" rel="prev" href={safeUrl(pagination.previous)}>{ru ? 'Предыдущая' : 'Previous'}</a>{/if}
        <span aria-current="page">{pagination.page} / {pagination.pages}</span>
        {#if pagination.next}<a class="zv-link" rel="next" href={safeUrl(pagination.next)}>{ru ? 'Следующая' : 'Next'}</a>{/if}
      </nav>
    {/if}
  </section>
{/if}
