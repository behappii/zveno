<script lang="ts">
  import { untrack } from 'svelte';
  import { ApiFailure, api } from '../../../packages/admin/src/kit/index';
  import type { RevisionRecord } from '../src/revisions/types';

  type Summary = Omit<RevisionRecord, 'snapshot' | 'createdAt'> & { createdAt: string };
  type Details = Summary & Pick<RevisionRecord, 'snapshot'>;
  type Page = { items: Summary[]; page: number; perPage: number; total: number };

  let { entryId, savedAt, busy, restore }: {
    entryId: number;
    savedAt: string;
    busy: boolean;
    restore: (id: number) => Promise<void>;
  } = $props();
  let expanded = $state(false);
  let list = $state<Page | null>(null);
  let selected = $state<Details | null>(null);
  let loading = $state(false);
  let error = $state('');

  const endpoint = $derived(`/api/cms/entries/${entryId}/revisions`);
  const date = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });

  let requestId = 0;

  async function load<T>(url: string, apply: (result: T) => void) {
    const id = ++requestId;
    loading = true;
    error = '';
    try {
      const result = await api.get<T>(url);
      if (id === requestId) apply(result);
    } catch (cause) {
      if (id === requestId) {
        error = cause instanceof ApiFailure ? cause.message : 'Не удалось загрузить историю правок.';
      }
    } finally {
      if (id === requestId) loading = false;
    }
  }

  function page(number: number) {
    selected = null;
    return load<Page>(`${endpoint}?page=${number}`, (result) => { list = result; });
  }

  // После сохранения обновляем историю. Запоздалый запрос пропускаем.
  $effect(() => {
    if (!expanded || !savedAt) return;
    untrack(() => {
      list = null;
      void page(1);
    });
    return () => { requestId++; };
  });

  function select(id: number) {
    selected = null;
    return load<Details>(`${endpoint}/${id}`, (result) => { selected = result; });
  }
</script>

<section class="zv-panel adm-revisions">
  <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary"
    aria-expanded={expanded} aria-controls="entry-revisions" onclick={() => { expanded = !expanded; }}>История правок</button>
  <div id="entry-revisions" hidden={!expanded}>
    {#if error}<p class="adm-error" role="alert">{error}</p>{/if}
    {#if loading}<p class="adm-loading" role="status">Загрузка</p>{/if}
    {#if list}
      <ul class="adm-revisions__list">
        {#each list.items as revision (revision.id)}
          <li>
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={loading || busy}
              aria-pressed={selected?.id === revision.id} onclick={() => select(revision.id)}>Версия {revision.version}</button>
            <time class="zv-count" datetime={revision.createdAt}>{date.format(new Date(revision.createdAt))}</time>
          </li>
        {:else}
          <li class="zv-count">Правок пока нет.</li>
        {/each}
      </ul>
      {#if list.total > list.perPage}
        {@const current = list.page}
        <div class="adm-actions">
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={loading || busy || current <= 1} onclick={() => page(current - 1)}>Назад</button>
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={loading || busy || current * list.perPage >= list.total} onclick={() => page(current + 1)}>Далее</button>
          <span class="zv-count">Страница {current} из {Math.ceil(list.total / list.perPage)}</span>
        </div>
      {/if}
    {/if}
    {#if selected}
      {@const revision = selected}
      <div class="adm-revisions__snapshot">
        <h3>{revision.snapshot.title}</h3>
        <p class="zv-count">Адрес: {revision.snapshot.slug}</p>
        <details>
          <summary>Поля и блоки версии</summary>
          <pre>{JSON.stringify({
            поля: revision.snapshot.data,
            блоки: revision.snapshot.blocks,
            термины: revision.snapshot.termIds,
            SEO: revision.snapshot.seo,
          }, null, 2)}</pre>
        </details>
        <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={loading || busy}
          onclick={() => restore(revision.id)}>Восстановить</button>
      </div>
    {/if}
  </div>
</section>

<style>
  .adm-revisions { min-width: 0; overflow-wrap: anywhere; }
  .adm-revisions__list { display: grid; gap: var(--space-8); list-style: none; padding: 0; }
  .adm-revisions__list li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-8); }
  .adm-revisions__snapshot { margin-top: var(--space-16); border-top: 1px solid var(--line); padding-top: var(--space-16); }
  .adm-revisions__snapshot pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  .adm-revisions__snapshot summary { cursor: pointer; min-height: var(--control-admin); align-content: center; }
</style>
