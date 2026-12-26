<script lang="ts">
  import type { CatalogItem } from '../../../../block-kit/src/catalog.ts';
  import { startDrag } from './drag.ts';
  import { editableField } from '../block-fields/fields.ts';

  let { blocks, insertionLabel, disabled, onadd, oncancel }: {
    blocks: readonly CatalogItem[];
    insertionLabel: string | null;
    disabled: boolean;
    onadd: (key: string) => void;
    oncancel: () => void;
  } = $props();

  let search = $state('');
  let searchInput: HTMLInputElement;
  const query = $derived(search.trim().toLocaleLowerCase());
  const filtered = $derived(blocks.filter((item) =>
    [item.label, item.category, item.key].some((value) => value.toLocaleLowerCase().includes(query))));
  const categories = $derived(Array.from(new Set(filtered.map(({ category }) => category))));

  export function focusSearch() {
    searchInput?.focus();
  }
</script>

<section class="library" aria-labelledby="builder-library">
  <h2 class="t-admin-h2" id="builder-library">Библиотека блоков</h2>
  <input class="zv-input" type="search" bind:this={searchInput} bind:value={search}
    aria-label="Найти блок" placeholder="Найти блок" />
  {#if insertionLabel}
    <div class="insertion">
      <span>{insertionLabel}</span>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={oncancel}>Отмена</button>
    </div>
  {/if}
  {#if !filtered.length}
    <p class="adm-notice">{query ? 'Блоки не найдены.' : 'Нет доступных блоков.'}</p>
  {/if}
  {#each categories as category (category)}
    <div class="category">
      <h3 class="t-admin-label">{category}</h3>
      <ul>
        {#each filtered.filter((item) => item.category === category) as item (item.key)}
          {@const unsupported = item.fields.filter((field) => !editableField(field.type))}
          <li>
            <button type="button" class="block" disabled={disabled || unsupported.length > 0}
              draggable={!disabled && !unsupported.length}
              ondragstart={(event) => startDrag(event, { type: item.key })}
              aria-describedby={unsupported.length ? `unsupported-${item.key}` : undefined}
              onclick={() => onadd(item.key)}>
              <span>{item.label}</span>
              <span class="add" aria-hidden="true">+</span>
            </button>
            {#if unsupported.length}
              <small id={`unsupported-${item.key}`}>Недоступные поля: {unsupported.map((field) => field.label).join(', ')}</small>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/each}
</section>

<style>
  .library, .category, ul {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-8);
  }

  .library {
    padding: var(--space-12);
    gap: var(--space-12);
  }

  input { width: 100%; min-width: 0; }

  h2, h3, ul {
    margin: 0;
  }

  h3, small {
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }

  ul {
    list-style: none;
    padding: 0;
  }

  .block {
    box-sizing: border-box;
    display: flex;
    gap: var(--space-8);
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: var(--control-admin);
    padding: var(--space-8) var(--space-12);
    text-align: left;
    overflow-wrap: anywhere;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    background: var(--bg);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
  }

  .block:hover:not(:disabled) {
    background: var(--blue-soft);
    border-color: var(--line-dashed-blue);
  }

  .block:disabled {
    color: var(--ink-3);
    cursor: default;
  }

  .add {
    color: var(--blue);
    font-size: 19px;
  }

  .block:disabled .add { color: inherit; }

  .insertion {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-8);
    border-radius: var(--radius-control);
    background: var(--blue-soft);
    color: var(--blue-deep);
    font-size: 13px;
  }
</style>
