<script lang="ts">
  import type { BuilderNode } from '../../../packages/block-kit/src/document.ts';
  import { acceptsDrag, droppedBlock, startDrag, type DraggedBlock } from './drag.ts';

  let { roots, selectedId, beforeId, disabled, labelFor, onselect, oninsert, ondropblock }: {
    roots: BuilderNode[];
    selectedId: string | null;
    beforeId: string | undefined;
    disabled: boolean;
    labelFor: (node: BuilderNode) => string;
    onselect: (id: string) => void;
    oninsert: (beforeId?: string) => void;
    ondropblock: (block: DraggedBlock, targetId?: string, after?: boolean) => void;
  } = $props();

  let list: HTMLElement;
  let dropId = $state<string | undefined>();
  let dropAfter = $state(false);
  let droppingAtEnd = $state(false);

  export function focusNode(id: string) {
    list?.querySelector<HTMLButtonElement>(`[data-layer-id="${CSS.escape(id)}"]`)?.focus();
  }

  function dragOver(event: DragEvent, id?: string) {
    if (disabled || !acceptsDrag(event)) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    dropId = id;
    dropAfter = event.clientY > rect.top + rect.height / 2;
    droppingAtEnd = id === undefined;
  }

  function clearDrop() {
    dropId = undefined;
    droppingAtEnd = false;
  }

  function drop(event: DragEvent, id?: string) {
    if (disabled) return;
    const block = droppedBlock(event);
    if (block) ondropblock(block, id, dropAfter);
    clearDrop();
  }
</script>

{#snippet nodes(items: BuilderNode[])}
  <ol>
    {#each items as item (item.id)}
      {@const label = labelFor(item)}
      <li>
        <div class="row" class:selected={item.id === selectedId} class:insert-before={item.id === beforeId}
          class:drop-before={dropId === item.id && !dropAfter} class:drop-after={dropId === item.id && dropAfter}>
          <button type="button" class="layer" data-layer-id={item.id} aria-pressed={item.id === selectedId}
            draggable={!disabled} ondragstart={(event) => startDrag(event, { id: item.id })} ondragend={clearDrop}
            ondragover={(event) => dragOver(event, item.id)} ondragleave={clearDrop} ondrop={(event) => drop(event, item.id)}
            onclick={() => onselect(item.id)}>
            <span class="grip" aria-hidden="true">⠿</span>
            {label}
          </button>
          <button type="button" class="add-before" disabled={disabled} aria-label={`Добавить блок перед «${label}»`}
            onclick={() => oninsert(item.id)}>+</button>
        </div>
        {#if item.children?.length}{@render nodes(item.children)}{/if}
      </li>
    {/each}
  </ol>
{/snippet}

<section class="layers" aria-labelledby="builder-layers" bind:this={list}>
  <h2 class="t-admin-h2" id="builder-layers">Порядок блоков</h2>
  {#if roots.length}
    {@render nodes(roots)}
    <button class="zv-btn zv-btn--admin zv-btn--secondary" class:drop-before={droppingAtEnd} type="button" {disabled}
      ondragover={(event) => dragOver(event)} ondragleave={clearDrop} ondrop={(event) => drop(event)}
      onclick={() => oninsert()}>Добавить блок</button>
  {:else}
    <p class="adm-notice">Страница пока пуста.</p>
  {/if}
</section>

<style>
  .layers {
    display: grid;
    gap: var(--space-8);
    border-top: 1px solid var(--line);
    padding: var(--space-12);
  }

  h2, ol { margin: 0; }

  ol {
    display: grid;
    gap: var(--space-4);
    list-style: none;
    padding: 0;
  }

  li ol { margin-inline-start: var(--space-8); }

  .row {
    position: relative;
    display: flex;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--bg);
  }

  .row.selected {
    outline: 1px solid var(--blue);
    border-color: var(--blue);
    background: var(--blue-soft);
  }

  .row.insert-before { border-top-color: var(--blue); }

  .layer, .add-before {
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: var(--ink);
    font: inherit;
    cursor: pointer;
    min-height: var(--control-admin);
  }

  .layer {
    flex: 1;
    display: flex;
    align-items: center;
    gap: var(--space-4);
    min-width: 0;
    padding: var(--space-4) var(--space-8);
    text-align: left;
    overflow-wrap: anywhere;
  }

  .grip {
    font-size: 16px;
    color: var(--ink-3);
  }

  .add-before {
    flex: 0 0 var(--control-admin);
    font-size: 19px;
    color: var(--blue);
  }

  .layer:hover, .add-before:hover:not(:disabled) { background: var(--line-faint); }
  .add-before:disabled { color: var(--ink-3); cursor: default; }

  .drop-before, .drop-after { position: relative; }
  .drop-before::before, .drop-after::after {
    content: "";
    position: absolute;
    pointer-events: none;
    z-index: 1;
    inset-inline: 0;
    height: 3px;
    background: var(--blue);
  }

  .drop-before::before { top: -2px; }
  .drop-after::after { bottom: -2px; }
</style>
