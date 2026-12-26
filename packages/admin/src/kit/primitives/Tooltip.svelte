<script lang="ts">
  import { Tooltip as BitsTooltip } from 'bits-ui';
  import { hasContext, type Snippet } from 'svelte';
  import TooltipProvider, { tooltipProvider } from './TooltipProvider.svelte';

  let { text, trigger, onclick }: {
    text: string;
    trigger: Snippet<[Record<string, unknown>]>;
    onclick?: () => void;
  } = $props();

  const grouped = hasContext(tooltipProvider);
  let open = $state(false);

  export function dismiss() {
    open = false;
  }
</script>

{#snippet content()}
  <span class="anchor">
    <BitsTooltip.Root bind:open>
      <BitsTooltip.Trigger {onclick}>
        {#snippet child({ props })}
          {@render trigger(props)}
        {/snippet}
      </BitsTooltip.Trigger>
      <BitsTooltip.ContentStatic>
        {#snippet child({ props })}
          {@const { style: _style, ...tooltipProps } = props}
          <span {...tooltipProps} class="tip" role="tooltip">{text}</span>
        {/snippet}
      </BitsTooltip.ContentStatic>
    </BitsTooltip.Root>
  </span>
{/snippet}

{#if grouped}
  {@render content()}
{:else}
  <TooltipProvider>{@render content()}</TooltipProvider>
{/if}

<style>
  .anchor { position: relative; display: inline-flex; }
  .tip {
    position: absolute;
    inset-block-start: calc(100% + var(--space-4));
    inset-inline-start: 0;
    z-index: 4;
    width: max-content;
    max-width: min(220px, 100vw - var(--space-24));
    padding: var(--space-4) var(--space-8);
    border-radius: var(--radius-chip);
    background: var(--bg-night);
    color: var(--night-ink);
    font-size: 13px;
  }
</style>
