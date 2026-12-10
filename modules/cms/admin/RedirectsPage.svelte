<script lang="ts">
  import { onMount } from 'svelte';
  import { ApiFailure, EmptyState, Field, Toolbar, api, can, session } from '../../../packages/admin/src/kit/index';

  type Redirect = { fromPath: string; toPath: string };
  type RedirectPage = { items: Redirect[]; total: number; page: number; perPage: number };
  type Destination = { id: number; title: string; locale: string };

  const endpoint = '/api/cms/redirects';
  const allowed = $derived(can($session?.user ?? null, 'redirects.manage'));
  let redirects = $state<RedirectPage | null>(null);
  let destinations = $state<Destination[]>([]);
  let fromPath = $state('');
  let destination = $state('');
  let search = $state('');
  let busy = $state(false);
  let error = $state('');
  let fields = $state<Record<string, string>>({});

  async function loadList(page = 1) {
    redirects = await api.get<RedirectPage>(`${endpoint}?page=${page}`);
  }

  async function loadDestinations() {
    const query = new URLSearchParams({ type: 'page', status: 'published', perPage: '100' });
    if (search.trim()) query.set('q', search.trim());
    destinations = (await api.get<{ items: Destination[] }>(`/api/cms/entries?${query}`)).items;
    if (!destinations.some(({ id }) => String(id) === destination)) destination = '';
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = '';
    fields = {};
    try {
      await work();
    } catch (failure) {
      error = failure instanceof ApiFailure ? failure.message : 'Не удалось выполнить действие.';
      fields = failure instanceof ApiFailure ? failure.fields ?? {} : {};
    } finally {
      busy = false;
    }
  }

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (!destination) return;
    await run(async () => {
      await api.post(endpoint, { fromPath: fromPath.trim(), entryId: Number(destination) });
      fromPath = '';
      destination = '';
      await loadList();
    });
  }

  async function remove(path: string) {
    if (busy || !window.confirm(`Удалить редирект с адреса ${path}?`)) return;
    await run(async () => {
      await api.delete(`${endpoint}?${new URLSearchParams({ fromPath: path })}`);
      const page = redirects?.page ?? 1;
      await loadList(redirects?.items.length === 1 && page > 1 ? page - 1 : page);
    });
  }

  onMount(() => {
    if (allowed) void run(async () => { await Promise.all([loadList(), loadDestinations()]); });
  });
</script>

{#if !allowed}
  <EmptyState title="Нет доступа" text="У вашей роли нет права управлять редиректами." />
{:else}
  <Toolbar title="Редиректы" />
  {#if error}<p class="adm-error" role="alert">{error}</p>{/if}
  <section class="zv-panel" aria-label="Добавить редирект">
    <form class="redirect-form" onsubmit={(event) => { event.preventDefault(); void run(loadDestinations); }}>
      <Field label="Поиск страницы" bind:value={search} disabled={busy} />
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="submit" disabled={busy}>Найти</button>
    </form>
    <form class="redirect-form" onsubmit={add}>
      <Field label="Исходный адрес" bind:value={fromPath} error={fields.fromPath} disabled={busy} />
      <Field label="Страница назначения" type="select" bind:value={destination} error={fields.entryId}
        options={[{ value: '', label: 'Выберите страницу' }, ...destinations.map(({ id, title, locale }) => ({ value: String(id), label: `${title} (${locale.toUpperCase()})` }))]}
        disabled={busy} />
      <button class="zv-btn zv-btn--admin zv-btn--primary" type="submit" disabled={busy || !fromPath.trim() || !destination}>Добавить редирект</button>
    </form>
  </section>
  {#if !redirects}
    <p class="adm-loading" role="status">{busy ? 'Загрузка' : 'Список редиректов недоступен'}</p>
  {:else if !redirects.items.length}
    <EmptyState title="Редиректов пока нет" text="Добавьте старый адрес страницы, чтобы перенаправить посетителей." />
  {:else}
    <div class="zv-table-wrap">
      <table class="zv-table redirect-table">
        <thead><tr><th scope="col">Исходный адрес</th><th scope="col">Назначение</th><th scope="col">Действия</th></tr></thead>
        <tbody>
          {#each redirects.items as { fromPath: path, toPath } (path)}
            <tr>
              <td class="redirect-path">{path}</td>
              <td class="redirect-path">{toPath}</td>
              <td><button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} onclick={() => remove(path)}>Удалить</button></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if redirects.total > redirects.perPage}
      <nav class="redirect-pagination" aria-label="Страницы редиректов">
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy || redirects.page === 1}
          onclick={() => run(() => loadList((redirects?.page ?? 1) - 1))}>Назад</button>
        <span>Страница {redirects.page}</span>
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy || redirects.page * redirects.perPage >= redirects.total}
          onclick={() => run(() => loadList((redirects?.page ?? 1) + 1))}>Далее</button>
      </nav>
    {/if}
  {/if}
{/if}

<style>
  .redirect-form { display: grid; gap: var(--space-12); margin: var(--space-16) 0; }
  .redirect-form button { justify-self: start; }
  .redirect-path { overflow-wrap: anywhere; }
  @media (max-width: 720px) {
    .redirect-table { min-width: 0; table-layout: fixed; }
    .redirect-table th, .redirect-table td { padding-inline: var(--space-8); }
    .redirect-table th { overflow-wrap: anywhere; }
    .redirect-table button { padding-inline: var(--space-8); }
  }
  .redirect-pagination { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-12); margin-top: var(--space-16); }
</style>
