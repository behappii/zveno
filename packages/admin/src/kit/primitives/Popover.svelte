<script lang="ts">
  import { Popover as BitsPopover } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import down from '../../../../../design/icons/chevron-down.svg';

  let { label, open = $bindable(false), children, onopen }: {
    label: string;
    open: boolean;
    children: Snippet;
    onopen?: () => void;
  } = $props();

  let anchor: HTMLDivElement;
  let keepOutsideFocus = false;

  function dismiss() {
    keepOutsideFocus = true;
    open = false;
  }

  function handleCloseAutoFocus(event: Event) {
    if (keepOutsideFocus) event.preventDefault();
    keepOutsideFocus = false;
  }
</script>

<!-- Pointer and focus events inside an iframe don't reach the parent document. -->
<svelte:window onblur={() => { if (open) dismiss(); }} />

<div class="anchor" bind:this={anchor}>
  <BitsPopover.Root bind:open onOpenChange={(value) => { if (value) onopen?.(); }}>
    <BitsPopover.Trigger class="trigger zv-btn zv-btn--admin zv-btn--secondary">
      {label} <img src={down} alt="" width="16" height="16" />
    </BitsPopover.Trigger>
    <!-- Keep content mounted so its data remains available while the panel is closed. -->
    <BitsPopover.ContentStatic
      forceMount trapFocus={false} preventOverflowTextSelection={false} aria-label={label}
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={handleCloseAutoFocus}
      onInteractOutside={(event) => {
        if (event.target instanceof Node && !anchor.contains(event.target)) keepOutsideFocus = true;
      }}
      onFocusOutside={(event) => {
        if (open && event.target instanceof Node && !anchor.contains(event.target)) dismiss();
      }}>
      {#snippet child({ props, open: visible })}
        <!-- The panel uses stylesheet positioning under the admin CSP. -->
        {@const { style: _style, ...panelProps } = props}
        <div {...panelProps} class="panel" hidden={!visible}>
          {@render children()}
        </div>
      {/snippet}
    </BitsPopover.ContentStatic>
  </BitsPopover.Root>
</div>

<style>
  .anchor { position: relative; }
  .anchor > :global(.trigger) {
    padding-inline: var(--space-8);
    gap: var(--space-4);
    font-size: 14px;
  }
  .panel {
    position: absolute;
    inset-block-start: calc(100% + var(--space-4));
    inset-inline-end: 0;
    z-index: 3;
    width: min(300px, 100vw - var(--space-24));
    max-height: calc(100dvh - 180px);
    overflow: auto;
    box-sizing: border-box;
    background: var(--bg);
    border: 1px solid var(--line-control);
    border-radius: var(--radius-button);
    padding: var(--space-12);
  }
  .panel:not([hidden]) { display: grid; gap: var(--space-8); }

  @media (max-width: 420px) {
    .anchor > :global(.trigger) { padding-inline: var(--space-4); font-size: 13px; }
  }
</style>
