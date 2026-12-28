<script lang="ts">
  import { formatDate, safeUrl, type TemplateProps } from '../../../theme-kit/src/index';
  export let props: TemplateProps;
  $: prefix = props.locale === props.site.defaultLocale ? '' : `/${props.locale}`;
  $: en = props.locale === 'en';
  $: pagination = props.archive?.pagination;
</script>
<section class="plain-archive">
  <h1 class="t-h2">{props.locale === 'en' ? 'Posts' : 'Записи'}</h1>
  {#each props.archive?.items ?? props.entries ?? [] as entry}
    <article>
      <h2 class="t-title-card-lg"><a href={safeUrl(`${prefix}/blog/${encodeURIComponent(entry.slug)}`)}>{entry.title}</a></h2>
      {#if entry.publishedAt}<p class="plain-meta">{formatDate(entry.publishedAt, props.locale)}</p>{/if}
      {#if typeof entry.data.excerpt === 'string'}<p>{entry.data.excerpt}</p>{/if}
    </article>
  {/each}
  {#if pagination && pagination.pages > 1}
    {@const previous = safeUrl(pagination.previous, '')}
    {@const next = safeUrl(pagination.next, '')}
    <nav class="archive-pages" aria-label={en ? 'Archive pages' : 'Страницы архива'}>
      {#if previous}<a rel="prev" href={previous}>{en ? 'Previous' : 'Назад'}</a>{/if}
      <span aria-current="page">{en ? `Page ${pagination.page} of ${pagination.pages}` : `Страница ${pagination.page} из ${pagination.pages}`}</span>
      {#if next}<a rel="next" href={next}>{en ? 'Next' : 'Далее'}</a>{/if}
    </nav>
  {/if}
</section>
