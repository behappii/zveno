<script lang="ts">
  import { textValue, type RichTextNode } from '../../../theme-kit/src/index';
  import RichText from '../../../theme-kit/src/RichText.svelte';
  export let props: Record<string, unknown>;
</script>
<section class="plain-rich-text">
  {#if props.heading}<h2 class="t-title-card-lg">{textValue(props.heading)}</h2>{/if}
  {#if props.doc && typeof props.doc === 'object'}
    <RichText nodes={[props.doc as RichTextNode]} />
  {:else}
    <p>{textValue(props.text)}</p>
  {/if}
</section>
