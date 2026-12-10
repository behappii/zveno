<script lang="ts">
  import { formatDate, type TemplateProps } from '../../../theme-kit/src/index';
  export let props: TemplateProps;
  $: prefix = props.locale === props.site.defaultLocale ? '' : `/${props.locale}`;
</script>
<section class="plain-archive">
  <h1 class="t-h2">{props.locale === 'en' ? 'Posts' : 'Записи'}</h1>
  {#each props.entries ?? [] as entry}
    <article>
      <h2 class="t-title-card-lg"><a href={`${prefix}/blog/${encodeURIComponent(entry.slug)}`}>{entry.title}</a></h2>
      {#if entry.publishedAt}<p class="plain-meta">{formatDate(entry.publishedAt, props.locale)}</p>{/if}
      {#if typeof entry.data.excerpt === 'string'}<p>{entry.data.excerpt}</p>{/if}
    </article>
  {/each}
</section>
