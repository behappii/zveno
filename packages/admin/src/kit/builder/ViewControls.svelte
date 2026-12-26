<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import Popover from '../primitives/Popover.svelte';
  import type { EditorView } from './view.ts';

  let { view, canUndo, canRedo, onundo, onredo, preview }: {
    view: EditorView;
    canUndo: boolean;
    canRedo: boolean;
    onundo: () => void;
    onredo: () => void;
    preview?: Snippet;
  } = $props();

  const widths = ['auto', '390', '768', '1280'] as const;
  let expanded = $state(false);
  let left: HTMLButtonElement;
  let right: HTMLButtonElement;

  onMount(() => {
    const narrow = window.matchMedia('(max-width: 900px)');
    const resize = () => view.setCompact(narrow.matches);
    resize();
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  });

  function escape(event: KeyboardEvent) {
    if (event.defaultPrevented || event.key !== 'Escape') return;
    // Let a modal opened from the inspector handle its own Escape.
    if (event.target instanceof Element && event.target.closest('dialog') !== left.closest('dialog')) return;
    if ($view.compact && ($view.left || $view.right)) {
      event.preventDefault();
      ($view.left ? left : right).focus();
      view.closeDrawer();
    }
  }
</script>

<svelte:window onkeydown={escape} />

{#snippet historyArrow()}
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v3" />
  </svg>
{/snippet}

<div class="controls">
  <div class="history" role="group" aria-label="История изменений">
    <button class="zv-icon-btn" type="button" aria-label="Отменить" title="Отменить"
      disabled={!canUndo} onclick={onundo}>{@render historyArrow()}</button>
    <button class="zv-icon-btn right" type="button" aria-label="Повторить" title="Повторить"
      disabled={!canRedo} onclick={onredo}>{@render historyArrow()}</button>
  </div>
  <div class="panels" role="group" aria-label="Боковые панели">
    <button class="zv-icon-btn" type="button" bind:this={left} aria-label="Блоки" title="Блоки"
      aria-expanded={$view.left} aria-controls="builder-tools" onclick={() => view.toggle('left')}>
      <span class="panel-icon" aria-hidden="true"></span>
    </button>
    <button class="zv-icon-btn" type="button" bind:this={right} aria-label="Свойства" title="Свойства"
      aria-expanded={$view.right} aria-controls="builder-inspector" onclick={() => view.toggle('right')}>
      <span class="panel-icon right" aria-hidden="true"></span>
    </button>
  </div>
  <Popover label="Предпросмотр" bind:open={expanded} onopen={view.closeDrawer}>
    <div class="t-admin-label">Ширина холста</div>
    <div class="widths" role="group" aria-label="Ширина предпросмотра">
      {#each widths as width}
        <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" aria-pressed={$view.width === width}
          onclick={() => { view.setWidth(width); expanded = false; }}>
          {width === 'auto' ? 'По ширине' : width + ' px'}
        </button>
      {/each}
    </div>
    {@render preview?.()}
  </Popover>
</div>

<style>
  .controls, .history, .panels { display: flex; align-items: center; }
  .controls { gap: var(--space-8); }
  .history button:disabled { color: var(--line-control); cursor: default; }
  .panels button[aria-expanded="true"], .widths button[aria-pressed="true"] {
    background: var(--blue-soft);
    color: var(--blue-deep);
  }
  .panel-icon {
    width: 20px;
    height: 16px;
    box-sizing: border-box;
    border: 2px solid currentColor;
    border-left-width: 7px;
    border-radius: var(--space-4);
  }
  .right { transform: scaleX(-1); }
  .zv-btn { padding-inline: var(--space-8); gap: var(--space-4); font-size: 14px; }
  .widths { display: grid; gap: var(--space-8); grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (max-width: 420px) {
    .controls { gap: 0; width: 100%; justify-content: space-between; }
  }
</style>
