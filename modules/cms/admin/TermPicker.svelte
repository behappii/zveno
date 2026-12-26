<script lang="ts">
  import { tick } from 'svelte';
  import { api, can, session } from '../../../packages/admin/src/kit/index';
  import Icon from '../../../packages/admin/src/kit/block-fields/Icon.svelte';
  import { byParent, listTerms, taxonomyLabel, termError, termsApi } from './lib/terms';
  import { slugify } from './lib/translit';
  import type { EntryTermsContext, TermInfo } from './lib/types';

  let { taxonomies, type, locale, termIds, disabled, error, setTermIds }: EntryTermsContext = $props();

  const applicable = $derived(taxonomies.filter(({ contentTypes }) => contentTypes.includes(type)));
  const canCreate = $derived(can($session?.user ?? null, 'terms.manage'));
  let groups = $state<Record<string, { items: TermInfo[]; error?: string }>>({});
  let scopeVersion = 0;
  let createFor = $state('');
  let creating = $state(false);
  let createError = $state('');
  let name = $state('');
  let manualSlug = $state('');
  const slug = $derived(slugify(name));
  let nameInput = $state<HTMLInputElement>();
  let createButton: HTMLButtonElement;
  let query = $state('');
  let searchInput = $state<HTMLInputElement>();
  const searchTerm = $derived(query.trim().toLocaleLowerCase(locale || undefined));

  $effect(() => {
    const scope = locale;
    const version = scopeVersion;
    groups = {};
    query = '';
    creating = false;
    resetCreation();
    for (const { name: taxonomy } of scope ? applicable : []) {
      void listTerms(taxonomy, scope).then((items) => {
        if (version === scopeVersion) groups[taxonomy] = { items };
      }).catch((error) => {
        if (version === scopeVersion) groups[taxonomy] = { items: [], error: termError(error) };
      });
    }
    return () => { scopeVersion++; };
  });

  function toggle(id: number, checked: boolean) {
    if (checked === termIds.includes(id)) return;
    setTermIds(checked ? [...termIds, id].sort((a, b) => a - b) : termIds.filter((value) => value !== id));
  }

  function chooseTag(id: number, selected: boolean) {
    toggle(id, selected);
    query = '';
    searchInput?.focus();
  }

  function resetCreation() {
    createFor = '';
    name = '';
    manualSlug = '';
    createError = '';
  }

  async function toggleCreation(taxonomy: string, button: HTMLButtonElement) {
    const open = createFor !== taxonomy;
    resetCreation();
    if (!open) return;
    createFor = taxonomy;
    createButton = button;
    await tick();
    nameInput?.focus();
  }

  async function create(taxonomy: string) {
    const group = groups[taxonomy];
    const title = name.trim();
    const address = slug || manualSlug.trim();
    if (!canCreate || disabled || creating || !locale || !title || !address || !group || group.error) return;
    const version = scopeVersion;
    const scope = locale;
    const launcher = createButton;
    creating = true;
    createError = '';
    try {
      const term = await api.post<TermInfo>(termsApi, { name: title, slug: address, locale: scope, taxonomy, parentId: null });
      if (version !== scopeVersion || scope !== locale) return;
      group.items = [...group.items, term].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
      if (!disabled && canCreate) toggle(term.id, true);
      resetCreation();
    } catch (error) {
      if (version === scopeVersion) createError = termError(error);
      return;
    } finally {
      if (version === scopeVersion) creating = false;
    }
    await tick();
    if (version === scopeVersion) launcher?.focus();
  }
</script>

{#snippet options(children: Map<number | null, TermInfo[]>, parent: number | null)}
  {#if children.has(parent)}
    <ul class="adm-term-tree">
      {#each children.get(parent) ?? [] as term (term.id)}
        <li>
          <label class="zv-check">
            <input type="checkbox" checked={termIds.includes(term.id)} {disabled}
              onchange={(event) => toggle(term.id, event.currentTarget.checked)} />
            {term.name}
          </label>
          {@render options(children, term.id)}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#each applicable as taxonomy, index (taxonomy.name)}
  {@const key = taxonomy.name}
  {@const group = groups[key]}
  {@const label = taxonomyLabel(key)}
  {@const isTag = key === 'tag'}
  {@const createLabel = isTag ? 'Добавить тег' : 'Добавить категорию'}
  <section class="zv-panel" aria-label={label}>
    <div class="zv-panel__head">
      <h2>{label}</h2>
      {#if canCreate && (key === 'category' || isTag) && group && !group.error}
        <button type="button" class="zv-link term-action" aria-label={createFor === key ? 'Отмена' : createLabel}
          aria-expanded={createFor === key} disabled={disabled || creating}
          onclick={(event) => toggleCreation(key, event.currentTarget)}>{createFor === key ? 'Отмена' : 'Добавить'}</button>
      {/if}
    </div>
    {#if index === 0 && error}<p class="adm-error" role="alert">{error}</p>{/if}
    {#if createFor === key && canCreate}
      <form class="term-form" onsubmit={(event) => { event.preventDefault(); void create(key); }}>
        <input bind:this={nameInput} bind:value={name} type="text" class="zv-input"
          aria-label={isTag ? 'Новый тег' : 'Новая категория'} placeholder="Название" required maxlength="300" disabled={disabled || creating} />
        {#if name.trim() && !slug}
          <label class="zv-field">Адрес
            <input bind:value={manualSlug} type="text" class="zv-input" pattern="[a-z0-9]+(-[a-z0-9]+)*"
              required maxlength="200" placeholder="my-term" disabled={disabled || creating} />
          </label>
        {/if}
        <button type="submit" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={disabled || creating}>
          {isTag ? 'Создать тег' : 'Создать категорию'}
        </button>
        {#if createError}<p class="adm-error" role="alert">{createError}</p>{/if}
      </form>
    {/if}
    {#if group?.error}
      <p class="adm-error" role="alert">{group.error}</p>
    {:else if !group}
      <p class="zv-count" role="status">Загрузка</p>
    {:else if isTag}
      {@const matches = group.items.filter(({ id, name }) =>
        !termIds.includes(id) && name.toLocaleLowerCase(locale || undefined).includes(searchTerm))}
      <div class="chosen-tags">
        {#each group.items.filter(({ id }) => termIds.includes(id)) as term (term.id)}
          <button type="button" class="tag-remove" aria-label={`Убрать тег ${term.name}`} {disabled}
            onclick={() => chooseTag(term.id, false)}>
            <span class="zv-chip zv-chip--blue">{term.name}<Icon name="close" /></span>
          </button>
        {/each}
      </div>
      <div class="tag-search">
        <input bind:this={searchInput} bind:value={query} type="search" class="zv-input" aria-label="Найти тег"
          placeholder="Найти тег" {disabled} />
        <div class="tag-matches">
          {#each matches as term (term.id)}
            <button type="button" class="tag-option" {disabled} onclick={() => chooseTag(term.id, true)}>{term.name}</button>
          {:else}
            <p class="zv-count">{searchTerm ? 'Теги не найдены.' : 'Нет доступных тегов.'}</p>
          {/each}
        </div>
      </div>
    {:else if group.items.length}
      {@render options(byParent(group.items), null)}
    {:else}
      <p class="zv-count">Пока нет терминов.</p>
    {/if}
  </section>
{/each}

<style>
  .term-form { display: grid; justify-items: start; gap: var(--space-8); }
  .term-form input, .term-form label, .tag-search input { width: 100%; min-width: 0; }
  .term-action, .tag-remove, .tag-option {
    min-height: var(--control-admin);
    border: 0;
    background: transparent;
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
  button:disabled { cursor: default; }
  .term-action { font-size: 0.875rem; }
  .chosen-tags { display: flex; flex-wrap: wrap; column-gap: var(--space-8); }
  .chosen-tags:empty { display: none; }
  .tag-remove { min-width: var(--control-admin); max-width: 100%; text-align: start; }
  .tag-remove span { gap: var(--space-4); overflow-wrap: anywhere; }
  .tag-remove span :global(svg) { flex-shrink: 0; }
  .tag-matches {
    display: none;
    max-height: 12rem;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-control);
    margin-top: var(--space-4);
  }
  .tag-search:focus-within .tag-matches { display: grid; }
  .tag-matches p, .tag-option { padding-inline: var(--space-8); }
  .tag-option { color: var(--ink); text-align: start; overflow-wrap: anywhere; }
  .tag-option:hover { background: var(--blue-soft); }
  .tag-option:focus-visible { outline-offset: calc(-1 * var(--focus-width)); }
</style>
