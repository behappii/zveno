<script lang="ts" module>
  let counter = 0;
</script>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { api } from './index';
  import MediaGrid from './MediaGrid.svelte';
  import MediaUpload from './MediaUpload.svelte';
  import { ApiFailure } from '../lib/api';
  import type { MediaItem, MediaPageResult } from '../lib/media';

  let { open = $bindable(false), onselect }: {
    open: boolean;
    onselect: (item: MediaItem) => void;
  } = $props();

  const titleId = `adm-picker-title-${++counter}`;
  let dialog: HTMLDialogElement | undefined;

  // Окно выбора рисуется внутри формы записи, а Enter в поле поиска отправил бы эту форму.
  // Поэтому элемент переносится в body на время жизни компонента: вне формы ни одно поле
  // окна (поиск, файловый ввод) не может отправить внешнюю форму, и ничего не нужно перехватывать.
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  let query = $state('');
  let page = $state(1);
  let result = $state<MediaPageResult | null>(null);
  let selected = $state<MediaItem | null>(null);
  let error = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requestId = 0;

  async function load() {
    const id = ++requestId;
    error = null;
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '24' });
      if (query.trim()) params.set('q', query.trim());
      const next = await api.get<MediaPageResult>(`/api/media?${params}`);
      if (id === requestId) result = next;
    } catch (failure) {
      if (id === requestId) error = failure instanceof ApiFailure ? failure.message : 'Не удалось загрузить медиатеку.';
    }
  }

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      selected = null;
      query = '';
      page = 1;
      dialog.showModal();
      load();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  });

  onDestroy(() => clearTimeout(timer));

  function search(value: string) {
    query = value;
    clearTimeout(timer);
    timer = setTimeout(() => { page = 1; load(); }, 250);
  }

  function choose(item: MediaItem | null) {
    if (!item) return;
    open = false;
    onselect(item);
  }

  function uploaded(items: MediaItem[]) {
    if (items.length > 0) selected = items[0];
    page = 1;
    load();
  }

  const pages = $derived(result ? Math.max(1, Math.ceil(result.total / result.perPage)) : 1);
</script>

<dialog class="adm-dialog" use:portal bind:this={dialog} aria-labelledby={titleId} onclose={() => { open = false; }}>
  <div class="adm-dialog__body zv-admin">
    <div class="adm-dialog__head">
      <h2 id={titleId}>Выбрать картинку</h2>
      <input class="zv-input zv-input--search" type="search" aria-label="Поиск по имени файла" placeholder="Поиск по имени"
        value={query} oninput={(event) => search(event.currentTarget.value)} />
    </div>
    <MediaUpload onuploaded={uploaded} />
    {#if error}<p class="adm-error" role="alert">{error}</p>{/if}
    {#if result && result.items.length > 0}
      <MediaGrid items={result.items} selectedId={selected?.id ?? null} onselect={(item) => { selected = item; }} ondblselect={choose} />
      {#if pages > 1}
        <div class="adm-pager">
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page <= 1}
            onclick={() => { page -= 1; load(); }}>Назад</button>
          <span class="zv-count">Страница {page} из {pages}</span>
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page >= pages}
            onclick={() => { page += 1; load(); }}>Вперёд</button>
        </div>
      {/if}
    {:else if result}
      <p class="zv-count">{query.trim() ? 'По этому запросу файлов нет.' : 'В медиатеке пока нет файлов. Загрузите первый.'}</p>
    {/if}
    <div class="adm-actions adm-dialog__foot">
      <button class="zv-btn zv-btn--admin zv-btn--primary" type="button" disabled={!selected}
        onclick={() => choose(selected)}>Выбрать</button>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { open = false; }}>Отмена</button>
    </div>
  </div>
</dialog>
