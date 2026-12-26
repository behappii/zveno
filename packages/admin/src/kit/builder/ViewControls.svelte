<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import down from '../../../../../design/icons/chevron-down.svg';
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
  let dropdown: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let left: HTMLButtonElement;
  let right: HTMLButtonElement;

  onMount(() => {
    const narrow = window.matchMedia('(max-width: 900px)');
    const resize = () => view.setCompact(narrow.matches);
    resize();
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  });

  function dismiss(event: Event) {
    if (expanded && !event.composedPath().includes(dropdown)) expanded = false;
  }

  function closePreview() {
    expanded = false;
    trigger.focus();
  }

  function escape(event: KeyboardEvent) {
    if (event.defaultPrevented || event.key !== 'Escape') return;
    // Let a modal opened from the inspector handle its own Escape.
    if (event.target instanceof Element && event.target.closest('dialog') !== trigger.closest('dialog')) return;
    if (expanded) {
      event.preventDefault();
      closePreview();
    } else if ($view.compact && ($view.left || $view.right)) {
      event.preventDefault();
      ($view.left ? left : right).focus();
      view.closeDrawer();
    }
  }
</script>

<svelte:window onpointerdown={dismiss} onfocusin={dismiss} onblur={() => expanded = false} onkeydown={escape} />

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
  <div class="dropdown" bind:this={dropdown}>
    <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" bind:this={trigger}
      aria-expanded={expanded} aria-controls="builder-preview-options"
      onclick={() => { view.closeDrawer(); expanded = !expanded; }}>
      Предпросмотр <img src={down} alt="" width="16" height="16" />
    </button>
    <div class="options" id="builder-preview-options" hidden={!expanded}>
      <div class="t-admin-label">Ширина холста</div>
      <div class="widths" role="group" aria-label="Ширина предпросмотра">
        {#each widths as width}
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" aria-pressed={$view.width === width}
            onclick={() => { view.setWidth(width); closePreview(); }}>
            {width === 'auto' ? 'По ширине' : width + ' px'}
          </button>
        {/each}
      </div>
      {@render preview?.()}
    </div>
  </div>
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
  .dropdown { position: relative; }
  .zv-btn { padding-inline: var(--space-8); gap: var(--space-4); font-size: 14px; }
  .options {
    position: absolute;
    top: calc(100% + var(--space-4));
    right: 0;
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
  .options:not([hidden]), .widths { display: grid; gap: var(--space-8); }
  .widths { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  @media (max-width: 420px) {
    .controls { gap: 0; width: 100%; justify-content: space-between; }
    .dropdown > .zv-btn { padding-inline: var(--space-4); font-size: 13px; }
  }
</style>
