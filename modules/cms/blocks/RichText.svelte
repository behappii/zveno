<script lang="ts">
  import RichText from '../../../packages/theme-kit/src/RichText.svelte';
  import { textValue, type RichTextNode } from '../../../packages/theme-kit/src/index';
  export let props: Record<string, unknown>;
  export let locale: string;
</script>

<section class="rich-text" class:split-section={typeof props.heading === 'string'} lang={locale}>
  {#if props.heading}<h2>{textValue(props.heading)}</h2>{/if}
  <div class="rich-text-body">
  {#if props.doc && typeof props.doc === 'object'}
    <RichText nodes={[props.doc as RichTextNode]} />
  {:else}
    <p>{textValue(props.text)}</p>
  {/if}
  </div>
</section>
