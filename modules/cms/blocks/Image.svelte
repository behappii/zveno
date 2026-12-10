<script lang="ts">
  import { isImageData, safeUrl, textValue } from '../../../packages/theme-kit/src/index';
  import Picture from '../../../packages/theme-kit/src/Picture.svelte';
  export let props: Record<string, unknown>;
  export let locale: string;
  $: src = safeUrl(props.src, '');
</script>

{#if isImageData(props.image)}
  <figure class="content-image" lang={locale}>
    <Picture image={props.image} />
    {#if props.caption}<figcaption>{textValue(props.caption)}</figcaption>{/if}
  </figure>
{:else if src || props.placeholder}
  <figure class="content-image" lang={locale}>
    {#if src}
      <img {src} alt={textValue(props.alt)} loading="lazy" />
    {:else}
      <div class="image-placeholder">{textValue(props.placeholder)}</div>
    {/if}
    {#if props.caption}<figcaption>{textValue(props.caption)}</figcaption>{/if}
  </figure>
{/if}
