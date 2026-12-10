<script lang="ts">
  import { safeSrcset, safeUrl, type ImageData } from './index';

  export let image: ImageData;
  export let sizes = '(max-width: 760px) 100vw, 760px';
  export let loading: 'lazy' | 'eager' = 'lazy';

  $: src = safeUrl(image.src, '');
  $: sources = image.sources
    .map((source) => ({ type: source.type, srcset: safeSrcset(source.srcset) }))
    .filter((source) => source.srcset !== '');
</script>

{#if src}
  <picture>
    {#each sources as source}
      <source type={source.type} srcset={source.srcset} {sizes} />
    {/each}
    <img {src} width={image.width} height={image.height} alt={image.alt} {loading} />
  </picture>
{/if}
