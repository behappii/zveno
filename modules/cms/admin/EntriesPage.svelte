<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    ApiFailure, EmptyState, Segmented, Tabs, Toolbar,
    api, can, link, location, navigate, plural, relativeDate, session,
  } from '@zveno/admin';
  import { adminEntryPath } from '../src/paths';
  import { contentSection } from './lib/sections';
  import { statusLabel, statusTone } from './lib/labels';
  import type { EntryList, TypesResponse } from './lib/types';

  const pathname = untrack(() => $location.pathname);
  const tabs = [
    { value: '', label: 'Все' },
    { value: 'published', label: 'Опубликованные' },
    { value: 'draft', label: 'Черновики' },
  ];

  let types = $state<TypesResponse | null>(null);
  let result = $state<EntryList | null>(null);
  let failure = $state<string | null>(null);
  let search = $state(new URLSearchParams($location.search).get('q') ?? '');
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const section = $derived(contentSection(pathname, types?.types));
  const base = $derived(section.base);
  const query = $derived(new URLSearchParams($location.search));
  const locale = $derived(query.get('locale') ?? types?.defaultLocale ?? '');
  const status = $derived(query.get('status') ?? '');
  const q = $derived(query.get('q') ?? '');
  const page = $derived(Math.max(1, Number(query.get('page')) || 1));
  const pageCount = $derived(result ? Math.max(1, Math.ceil(result.total / result.perPage)) : 1);
  const canCreate = $derived(can($session?.user ?? null, 'entries.edit'));
  const filtered = $derived(status !== '' || q !== '');

  const message = (error: unknown) =>
    error instanceof ApiFailure ? error.message : `Не удалось загрузить раздел «${section.title}».`;
  const ordered = (codes: string[]) =>
    (types?.locales ?? []).filter((code) => codes.includes(code));

  // Смена фильтра возвращает на первую страницу; смена страницы фильтры сохраняет.
  function setQuery(changes: Record<string, string>) {
    const next = new URLSearchParams($location.search);
    next.delete('type');
    if (!('page' in changes)) next.delete('page');
    for (const key of Object.keys(changes)) {
      if (changes[key]) next.set(key, changes[key]);
      else next.delete(key);
    }
    const text = next.toString();
    navigate(text ? `${base}?${text}` : base, { replace: true });
  }

  function onSearch(event: Event) {
    search = (event.currentTarget as HTMLInputElement).value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => setQuery({ q: search.trim() }), 300);
  }

  onMount(() => {
    api.get<TypesResponse>('/api/cms/types')
      .then((value) => { types = value; })
      .catch((error) => { failure = message(error); });
    return () => clearTimeout(searchTimer);
  });

  $effect(() => {
    if (!types) return;
    const params = new URLSearchParams({ locale, type: section.type, page: String(page) });
    if (status) params.set('status', status);
    if (q) params.set('q', q);
    // Ответ на устаревший запрос не должен затирать свежий.
    let cancelled = false;
    api.get<EntryList>(`/api/cms/entries?${params}`)
      .then((value) => {
        if (cancelled) return;
        result = value;
        failure = null;
      })
      .catch((error) => {
        if (!cancelled) failure = message(error);
      });
    return () => {
      cancelled = true;
    };
  });
</script>

<Toolbar title={section.title}>
  {#if types}
    <Segmented
      label="Язык контента"
      items={types.locales.map((code) => ({ value: code, label: code.toUpperCase() }))}
      value={locale}
      onchange={(value) => setQuery({ locale: value })}
    />
  {/if}
  <input
    class="zv-input zv-input--search"
    type="search"
    aria-label={section.search}
    placeholder={section.search}
    value={search}
    oninput={onSearch}
  />
  {#if canCreate}
    <a class="zv-btn zv-btn--admin zv-btn--primary" href={`${base}/new?locale=${locale}`} use:link>{section.create}</a>
  {/if}
</Toolbar>

<Tabs items={tabs} value={status} onchange={(value) => setQuery({ status: value })} />

{#if failure}
  <p class="adm-error" role="alert">{failure}</p>
{:else if !result}
  <p class="adm-loading" role="status">Загрузка</p>
{:else if result.items.length === 0}
  {#if filtered}
    <EmptyState title="Ничего не найдено" text={section.filteredText}>
      <button class="zv-btn zv-btn--secondary" type="button" onclick={() => { search = ''; setQuery({ status: '', q: '' }); }}>
        {section.all}
      </button>
    </EmptyState>
  {:else}
    <EmptyState title={section.empty} text={section.emptyText}>
      {#if canCreate}
        <a class="zv-btn zv-btn--secondary" href={`${base}/new?locale=${locale}`} use:link>{section.create}</a>
      {/if}
    </EmptyState>
  {/if}
{:else}
  <div class="zv-table-wrap">
    <table class="zv-table">
      <thead>
        <tr>
          <th scope="col">Заголовок</th>
          <th scope="col">Языки</th>
          <th scope="col">Статус</th>
          <th scope="col">Изменено</th>
        </tr>
      </thead>
      <tbody>
        {#each result.items as item (item.id)}
          <tr>
            <td><a class="adm-wrap" href={adminEntryPath(item.type, item.id)} use:link>{item.title}</a></td>
            <td>
              <span class="adm-chips">
                {#each ordered(item.translations.map((translation) => translation.locale)) as code (code)}
                  <span class="zv-chip zv-chip--lang">{code.toUpperCase()}</span>
                {/each}
              </span>
            </td>
            <td><span class={`zv-tag zv-tag--sm zv-tag--md zv-tag--${statusTone(item.status)}`}>{statusLabel(item.status)}</span></td>
            <td>{relativeDate(item.updatedAt)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <div class="adm-pager">
    <span class="zv-count">{plural(result.total, section.count)}</span>
    {#if pageCount > 1}
      <span class="zv-row">
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page <= 1}
          onclick={() => setQuery({ page: String(page - 1) })}>Назад</button>
        <span class="zv-count">Страница {page} из {pageCount}</span>
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page >= pageCount}
          onclick={() => setQuery({ page: String(page + 1) })}>Дальше</button>
      </span>
    {/if}
  </div>
{/if}
