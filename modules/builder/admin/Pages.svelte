<script lang="ts">
  import { tick } from 'svelte';
  import { ApiFailure, EmptyState, Toolbar, api, can, link, navigate, session } from '../../../packages/admin/src/kit/index';
  import type { DocumentRecord, DocumentSummary, NewDocument } from '../src/store.ts';
  import { catalogPath, documentsPath, pagesPath, publicationLabel, publicPath, type CatalogResponse } from './pages.ts';

  const canEdit = $derived(can($session?.user ?? null, 'builder.edit'));
  let documents = $state<DocumentSummary[]>([]);
  let catalog = $state<CatalogResponse>();
  let error = $state('');
  let creating = $state(false);
  let submitting = $state(false);
  let formError = $state<ApiFailure>();
  let title = $state('');
  let key = $state('');
  let locale = $state('');
  let titleInput = $state<HTMLInputElement>();
  let createButton = $state<HTMLButtonElement>();
  let reload = $state(0);

  $effect(() => {
    if (!canEdit) return;
    reload;
    let active = true;
    Promise.all([
      api.get<{ documents: DocumentSummary[] }>(documentsPath),
      api.get<CatalogResponse>(catalogPath),
    ]).then(([result, list]) => {
      if (!active) return;
      documents = result.documents;
      catalog = list;
      locale = list.defaultLocale;
    }).catch((failure) => {
      if (active) error = failure instanceof ApiFailure ? failure.message : 'Не удалось загрузить список страниц.';
    });
    return () => { active = false; };
  });

  async function showForm() {
    creating = true;
    await tick();
    titleInput?.focus();
  }

  async function hideForm() {
    creating = false;
    await tick();
    createButton?.focus();
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || !canEdit) return;
    const input: NewDocument = { kind: 'page', title: title.trim(), key, locale, document: { schemaVersion: 1, roots: [] } };
    submitting = true;
    formError = undefined;
    try {
      const record = await api.post<DocumentRecord>(documentsPath, input);
      navigate(`${pagesPath}/${record.id}`);
    } catch (failure) {
      formError = failure instanceof ApiFailure ? failure : new ApiFailure(0, 'unknown', 'Не удалось создать страницу.');
    } finally {
      submitting = false;
    }
  }
</script>

<Toolbar title="Страницы">
  {#if canEdit && catalog && !creating}
    <button type="button" class="zv-btn zv-btn--admin zv-btn--primary" bind:this={createButton} onclick={showForm}>
      Новая страница
    </button>
  {/if}
</Toolbar>

{#if !canEdit}
  <p class="adm-error" role="alert">У вас нет доступа к страницам конструктора.</p>
{:else if error}
  <p class="adm-error" role="alert">{error}</p>
  <div class="adm-actions">
    <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => { error = ''; reload++; }}>
      Повторить
    </button>
  </div>
{:else if !catalog}
  <p class="adm-notice" role="status">Загружаем страницы…</p>
{:else}
  {#if creating}
    <section class="create-card" aria-labelledby="create-heading">
      <h2 class="t-admin-h2" id="create-heading">Новая страница</h2>
      <form class="adm-stack" onsubmit={create}>
        <div class="adm-grid">
          <label class="zv-field">
            Заголовок страницы
            <input class="zv-input" bind:this={titleInput} bind:value={title} required maxlength="300" disabled={submitting}
              aria-invalid={Boolean(formError?.fields?.title)} />
          </label>
          <label class="zv-field">
            Адрес страницы
            <input class="zv-input" bind:value={key} required maxlength="100" pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              disabled={submitting} aria-describedby="page-key-help" aria-invalid={Boolean(formError?.fields?.key)} />
            <span id="page-key-help">Строчные латинские буквы и цифры, слова через дефис.</span>
          </label>
          <label class="zv-field">
            Язык
            <select class="zv-input" bind:value={locale} disabled={submitting} aria-invalid={Boolean(formError?.fields?.locale)}>
              {#each catalog.locales as code (code)}
                <option value={code}>{code.toUpperCase()}</option>
              {/each}
            </select>
          </label>
        </div>
        {#if formError}
          <div class="adm-error" role="alert">
            {formError.message}
            {#each Object.values(formError.fields ?? {}) as message}
              <div>{message}</div>
            {/each}
          </div>
        {/if}
        <div class="adm-actions">
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={submitting} onclick={hideForm}>Отмена</button>
          <button type="submit" class="zv-btn zv-btn--admin zv-btn--primary" disabled={submitting || !title.trim()}>
            {submitting ? 'Создаём…' : 'Создать страницу'}
          </button>
        </div>
      </form>
    </section>
  {/if}
  {#if documents.length}
    <div class="zv-table-wrap">
      <table class="zv-table builder-pages">
        <thead>
          <tr><th scope="col">Заголовок</th><th scope="col">Адрес</th><th scope="col">Язык</th><th scope="col">Статус</th></tr>
        </thead>
        <tbody>
          {#each documents as document (document.id)}
            <tr>
              <td><a href={`${pagesPath}/${document.id}`} use:link>{document.title}</a></td>
              <td>
                {#if document.publishedRevision !== null}
                  <a href={publicPath(document)}>{publicPath(document)}</a>
                {:else}
                  {publicPath(document)}
                {/if}
              </td>
              <td><span class="zv-chip zv-chip--lang">{document.locale.toUpperCase()}</span></td>
              <td>
                <span class="zv-tag zv-tag--sm zv-tag--md"
                  class:zv-tag--blue={document.publishedRevision === document.revision}
                  class:zv-tag--gray={document.publishedRevision !== document.revision}>{publicationLabel(document)}</span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if !creating}
    <EmptyState title="Страниц пока нет" text="Создайте страницу и соберите её из блоков.">
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={showForm}>Создать первую страницу</button>
    </EmptyState>
  {/if}
{/if}

<style>
  .create-card {
    display: grid;
    gap: var(--space-12);
    padding: var(--space-20);
    border: 1px solid var(--line);
    border-radius: var(--radius-button);
    background: var(--bg);
  }

  h2 { margin: 0; }

  .builder-pages {
    min-width: 470px;
    overflow-wrap: anywhere;
  }
</style>
