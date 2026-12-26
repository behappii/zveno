<script lang="ts">
  import type { BuilderBlockProps } from '../../../packages/theme-kit/src/index.ts';

  let { children, layout }: BuilderBlockProps = $props();
</script>

{#if layout}
  <svelte:element this={layout.type === 'builder/section' ? 'section' : 'div'} class={layout.class} data-builder-id={layout.id}>
    {@render children?.()}
  </svelte:element>
{/if}
