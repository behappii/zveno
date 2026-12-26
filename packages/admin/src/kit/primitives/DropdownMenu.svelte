<script lang="ts">
  import { DropdownMenu as BitsMenu } from 'bits-ui';
  import down from '../../../../../design/icons/chevron-down.svg';
  import type { MenuAction } from './menu-action.ts';

  let { label, items }: { label: string; items: readonly MenuAction[] } = $props();
  let open = $state(false);
  let activeItems = $state.raw<readonly MenuAction[]>([]);
  let trigger = $state<HTMLButtonElement | null>(null);
  let menu: HTMLDivElement;
  let preserveFocus = false;

  export function focusTrigger() {
    trigger?.focus();
  }

  function dismiss() {
    if (!open) return;
    preserveFocus = true;
    open = false;
  }

  function focusMenu(event: Event) {
    event.preventDefault();
    const firstItem = menu.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])');
    (firstItem ?? menu).focus();
  }
</script>

<svelte:window onblur={dismiss} />

<div class="anchor">
  <BitsMenu.Root bind:open onOpenChange={(value) => { if (value) activeItems = items; }}>
    <BitsMenu.Trigger bind:ref={trigger} class="trigger zv-btn zv-btn--admin zv-btn--secondary">
      {label} <img src={down} alt="" width="16" height="16" />
    </BitsMenu.Trigger>
    <BitsMenu.ContentStatic aria-label={label} preventScroll={false} preventOverflowTextSelection={false}
      onOpenAutoFocus={focusMenu}
      onCloseAutoFocus={(event) => {
        if (preserveFocus) event.preventDefault();
        preserveFocus = false;
      }}>
      {#snippet child({ props })}
        {@const { style: _style, ...menuProps } = props}
        <div {...menuProps} class="menu" bind:this={menu}>
          {#each activeItems as { id, label: itemLabel, disabled, run } (id)}
            <BitsMenu.Item class="item" {disabled} onSelect={run}>{itemLabel}</BitsMenu.Item>
          {/each}
        </div>
      {/snippet}
    </BitsMenu.ContentStatic>
  </BitsMenu.Root>
</div>

<style>
  .anchor { position: relative; }
  .anchor > :global(.trigger) {
    padding-inline: var(--space-8);
    gap: var(--space-4);
    font-size: 14px;
  }

  .menu {
    position: absolute;
    inset-block-start: calc(100% + var(--space-4));
    inset-inline-end: 0;
    z-index: 3;
    width: max-content;
    max-width: min(250px, 100vw - var(--space-24));
    max-height: calc(100dvh - var(--space-88));
    overflow: auto;
    box-sizing: border-box;
    background: var(--bg);
    border: 1px solid var(--line-control);
    border-radius: var(--radius-control);
    padding: var(--space-4);
  }

  .menu :global(.item) {
    display: flex;
    align-items: center;
    min-height: var(--control-admin);
    padding-inline: var(--space-8);
    border-radius: var(--radius-chip);
    font-size: 14px;
    cursor: pointer;
  }
  .menu :global(.item[data-highlighted]) {
    background: var(--blue-soft);
    color: var(--blue-deep);
  }
  .menu :global(.item:focus-visible) {
    outline: var(--focus-width) solid var(--focus);
    outline-offset: calc(-1 * var(--focus-width));
  }
  .menu :global(.item[data-disabled]) { color: var(--ink-3); cursor: default; }

  @supports (anchor-scope: --zveno-menu) and (position-area: block-end span-inline-start) {
    .anchor { anchor-scope: --zveno-menu; }
    .anchor > :global(.trigger) { anchor-name: --zveno-menu; }
    .menu {
      position: fixed;
      position-anchor: --zveno-menu;
      position-area: block-end span-inline-start;
      position-try-fallbacks: flip-block;
      inset: auto;
      justify-self: end;
      align-self: start;
      margin-block: var(--space-4);
      max-height: calc(100% - var(--space-8));
    }
  }
</style>
