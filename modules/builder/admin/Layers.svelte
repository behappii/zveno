<script lang="ts">
  import { tick } from 'svelte';
  import type { BuilderNode } from '../../../packages/block-kit/src/document.ts';
  import type { Destination } from './commands.ts';
  import { acceptsDrag, droppedBlock, dropPlacement, startDrag, type DraggedBlock, type DropPlacement } from './drag.ts';

  let { roots, selectedId, beforeId, disabled, labelFor, canAppend, onselect, oninsert, ondropblock, onmove, oncanmove }: {
    roots: BuilderNode[];
    selectedId: string | null;
    beforeId: string | undefined;
    disabled: boolean;
    labelFor: (node: BuilderNode) => string;
    canAppend: (node: BuilderNode) => boolean;
    onselect: (id: string) => void;
    oninsert: (destination?: Destination) => void;
    ondropblock: (block: DraggedBlock, targetId?: string, placement?: DropPlacement) => void;
    onmove: (id: string, destination: Destination) => void;
    oncanmove: (id: string, destination: Destination) => boolean;
  } = $props();

  let list: HTMLElement;
  let dropId = $state<string | undefined>();
  let placement = $state<DropPlacement>('before');
  let droppingAtEnd = $state(false);
  let movingId = $state<string>();
  let moveIndex = $state(0);
  let moveControl = $state<HTMLSelectElement>();
  let cancelControl = $state<HTMLButtonElement>();
  const places = $derived(movingId ? destinations(movingId, roots, 'Страница') : []);

  function destinations(
    id: string, nodes: BuilderNode[], parentLabel: string, parentId?: string,
  ): (Destination & { label: string })[] {
    const options: (Destination & { label: string })[] = [];
    for (const [index, node] of nodes.entries()) {
      const label = `${labelFor(node)} (${index + 1})`;
      const before = { parentId, beforeId: node.id };
      if (oncanmove(id, before)) options.push({ ...before, label: `${parentLabel} / Перед «${label}»` });
      if (canAppend(node)) options.push(...destinations(id, node.children ?? [], `${parentLabel} / ${label}`, node.id));
    }
    if (oncanmove(id, { parentId })) options.push({ parentId, label: `${parentLabel} / В конец` });
    return options;
  }

  export function focusNode(id: string) {
    list?.querySelector<HTMLButtonElement>(`[data-layer-id="${CSS.escape(id)}"]`)?.focus();
  }

  async function beginMove(id: string) {
    movingId = id;
    moveIndex = 0;
    await tick();
    (moveControl ?? cancelControl)?.focus();
  }

  async function finishMove(destination?: Destination) {
    const id = movingId;
    if (!id) return;
    movingId = undefined;
    if (destination) {
      const { parentId, beforeId } = destination;
      onmove(id, { parentId, beforeId });
    }
    await tick();
    focusNode(id);
  }

  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !movingId) return;
    event.preventDefault();
    void finishMove();
  }

  function dragOver(event: DragEvent, node?: BuilderNode) {
    if (disabled || !acceptsDrag(event)) return;
    dropId = node?.id;
    placement = dropPlacement(event, event.currentTarget as HTMLElement, Boolean(node && canAppend(node)));
    droppingAtEnd = !node;
  }

  function clearDrop() {
    dropId = undefined;
    droppingAtEnd = false;
  }

  function drop(event: DragEvent, id?: string) {
    if (disabled) return;
    const block = droppedBlock(event);
    if (block) ondropblock(block, id, placement);
    clearDrop();
  }
</script>

{#snippet nodes(items: BuilderNode[], parentId?: string)}
  <ol>
    {#each items as item (item.id)}
      {@const label = labelFor(item)}
      <li>
        <div class="row" class:selected={item.id === selectedId} class:insert-before={item.id === beforeId}
          class:drop-before={dropId === item.id && placement === 'before'}
          class:drop-after={dropId === item.id && placement === 'after'}
          class:drop-inside={dropId === item.id && placement === 'inside'}>
          <button type="button" class="layer" data-layer-id={item.id} aria-pressed={item.id === selectedId}
            draggable={!disabled} ondragstart={(event) => { focusNode(item.id); startDrag(event, { id: item.id }); }} ondragend={clearDrop}
            ondragover={(event) => dragOver(event, item)} ondragleave={clearDrop} ondrop={(event) => drop(event, item.id)}
            onclick={() => onselect(item.id)}>
            <span class="grip" aria-hidden="true">⠿</span>
            {label}
          </button>
          <button type="button" class="add-before" disabled={disabled} aria-label={`Добавить блок перед «${label}»`}
            onclick={() => oninsert({ parentId, beforeId: item.id })}>+</button>
        </div>
        {#if item.id === selectedId && canAppend(item) && (item.type !== 'builder/columns' || (item.children?.length ?? 0) < 4)}
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary add-inside" {disabled}
            onclick={() => oninsert({ parentId: item.id })}>Добавить внутрь</button>
        {/if}
        {#if item.children?.length}{@render nodes(item.children, item.id)}{/if}
      </li>
    {/each}
  </ol>
{/snippet}

<svelte:window onkeydown={cancelOnEscape} />

<section class="layers" aria-labelledby="builder-layers" bind:this={list}>
  <h2 class="t-admin-h2" id="builder-layers">Порядок блоков</h2>
  {#if roots.length}
    {@render nodes(roots)}
    {#if movingId}
      <div class="move-options">
        {#if places.length}
          <label class="zv-field">Куда переместить блок
            <select class="zv-input" bind:this={moveControl} bind:value={moveIndex} {disabled}>
              {#each places as place, index (`${place.parentId ?? ''}:${place.beforeId ?? ''}`)}
                <option value={index}>{place.label}</option>
              {/each}
            </select>
          </label>
          <button type="button" class="zv-btn zv-btn--admin zv-btn--primary" disabled={disabled || !places[moveIndex]}
            onclick={() => finishMove(places[moveIndex])}>Переместить</button>
        {:else}
          <p class="adm-notice" role="status">Для этого блока нет доступных позиций.</p>
        {/if}
        <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" bind:this={cancelControl}
          onclick={() => finishMove()}>Отменить перенос</button>
      </div>
    {:else if selectedId}
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" {disabled}
        onclick={() => { if (selectedId) void beginMove(selectedId); }}>Переместить блок</button>
    {/if}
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

  .move-options {
    display: grid;
    gap: var(--space-8);
    min-width: 0;
  }

  .move-options .zv-input { width: 100%; }
  .add-inside { margin-block: var(--space-4); width: 100%; }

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
  .row.drop-inside { outline: 2px solid var(--blue); background: var(--blue-soft); }
</style>
