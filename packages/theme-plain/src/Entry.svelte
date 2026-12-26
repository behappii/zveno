<script lang="ts">
  import { blockComponents } from 'virtual:zveno-registry';
  import { safeUrl, formatDate, isImageData, type TemplateProps } from '../../theme-kit/src/index';
  import Picture from '../../theme-kit/src/Picture.svelte';
  import Blocks from '../../theme-kit/src/Blocks.svelte';
  export let props: TemplateProps;
  export let post = false;
</script>

{#if props.entry}
  <article class="plain-entry">
    <h1 class="t-h2">{props.entry.title}</h1>
    {#if post && props.entry.publishedAt}<p class="plain-meta">{formatDate(props.entry.publishedAt, props.locale)}</p>{/if}
    {#if post && isImageData(props.entry.data.cover)}
      <figure class="plain-image"><Picture image={props.entry.data.cover} loading="eager" /></figure>
    {/if}
    <Blocks blocks={props.entry.blocks} registry={blockComponents} locale={props.locale} assetBase={props.assetBase} versions={props.blockVersions ?? {}} />
    {#if post && (props.navigation?.previous || props.navigation?.next)}
      <nav aria-label={props.locale === 'en' ? 'Adjacent posts' : 'Соседние записи'}>
        {#if props.navigation.previous}<a href={safeUrl(props.navigation.previous.href)}>{props.navigation.previous.title}</a>{/if}
        {#if props.navigation.next}<a href={safeUrl(props.navigation.next.href)}>{props.navigation.next.title}</a>{/if}
      </nav>
    {/if}
  </article>
{/if}
