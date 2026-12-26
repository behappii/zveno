<script lang="ts">
  import { DropdownMenu } from 'bits-ui';
  import type { MenuAction } from './menu-action.ts';

  let { items }: { items: readonly MenuAction[] } = $props();
</script>

{#each items as { id, label, disabled, run } (id)}
  <DropdownMenu.Item class="item" {disabled} onSelect={run}>{label}</DropdownMenu.Item>
{/each}

<style>
  :global(.adm-action-menu) {
    width: max-content;
    max-width: min(250px, 100vw - var(--space-24));
    overflow: auto;
    box-sizing: border-box;
    background: var(--bg);
    border: 1px solid var(--line-control);
    border-radius: var(--radius-control);
    padding: var(--space-4);
  }
  :global(.adm-action-menu .item) {
    display: flex;
    align-items: center;
    min-height: var(--control-admin);
    padding-inline: var(--space-8);
    border-radius: var(--radius-chip);
    font-size: 14px;
    cursor: pointer;
  }
  :global(.adm-action-menu .item[data-highlighted]) {
    background: var(--blue-soft);
    color: var(--blue-deep);
  }
  :global(.adm-action-menu .item:focus-visible) {
    outline: var(--focus-width) solid var(--focus);
    outline-offset: calc(-1 * var(--focus-width));
  }
  :global(.adm-action-menu .item[data-disabled]) { color: var(--ink-3); cursor: default; }
</style>
