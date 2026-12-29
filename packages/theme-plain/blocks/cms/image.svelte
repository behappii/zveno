<script lang="ts">
  import { isImageData, safeUrl, textValue } from '@zveno/theme-kit';
  import Picture from '@zveno/theme-kit/Picture.svelte';
  export let props: Record<string, unknown>;
</script>
<figure class="plain-image">
  {#if isImageData(props.image)}
    <Picture image={props.image} />
  {:else if safeUrl(props.src, '')}
    <img src={safeUrl(props.src, '')} alt={textValue(props.alt)} loading="lazy" />
  {:else if props.placeholder}
    <p>{textValue(props.placeholder)}</p>
  {/if}
  {#if props.caption}<figcaption>{textValue(props.caption)}</figcaption>{/if}
</figure>
