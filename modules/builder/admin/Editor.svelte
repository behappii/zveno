<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { ApiFailure, api, can, navigate, session, setNavigationGuard } from '../../../packages/admin/src/kit/index';
  import Workspace from '../../../packages/admin/src/kit/builder/Workspace.svelte';
  import type { DocumentRecord } from '../src/store.ts';
  import Samples from './Samples.svelte';
  import Toolbar, { type Width } from './Toolbar.svelte';
  import { availableBlocks, catalogPath, documentsPath, pagesPath, publicPath, type CatalogResponse } from './pages.ts';
  import { createEditorSession, type EditorSession } from './session.ts';

  let { params }: { params: { id: string } } = $props();

  const canEdit = $derived(can($session?.user ?? null, 'builder.edit'));
  const canPublish = $derived(can($session?.user ?? null, 'builder.publish'));
  const endpoint = $derived(`${documentsPath}/${encodeURIComponent(params.id)}`);
  let editor = $state<EditorSession>();
  let catalog = $state<CatalogResponse>();
  let record = $state<DocumentRecord>();
  let slug = $state<string>();
  let loadError = $state('');
  let reloadError = $state('');
  let loadAttempt = $state(0);
  let reloading = $state(false);
  let leaving = $state(false);
  let inlineDirty = $state(false);
  let width = $state<Width>('768');
  let widthChosen = false;
  const disabled = $derived(Boolean($editor?.publishing || reloading || leaving || !canEdit));

  function message(cause: unknown) {
    return cause instanceof ApiFailure ? cause.message : 'Не удалось загрузить страницу.';
  }

  $effect(() => {
    if (!canEdit) return;
    loadAttempt;
    const url = endpoint;
    let active = true;
    let current: EditorSession | undefined;
    Promise.all([
      api.get<DocumentRecord>(url),
      api.get<CatalogResponse>(catalogPath),
    ]).then(([document, descriptions]) => {
      if (!active) return;
      descriptions.blocks = availableBlocks(descriptions, document);
      slug = undefined;
      current = createEditorSession(document, {
        save: (input) => api.put<DocumentRecord>(`${url}/draft`, input),
        publish: (expectedRevision) => api.post<DocumentRecord>(`${url}/publish`, { expectedRevision }),
      }, new Map(descriptions.blocks.map((block) => [block.key, block])));
      record = document;
      catalog = descriptions;
      editor = current;
    }).catch((cause) => {
      if (active) loadError = message(cause);
    });
    return () => {
      active = false;
      current?.dispose();
    };
  });

  onMount(() => {
    const narrow = window.matchMedia('(max-width: 720px)');
    const fitViewport = () => {
      if (!widthChosen) width = narrow.matches ? '390' : '768';
    };
    fitViewport();
    narrow.addEventListener('change', fitViewport);
    const dirty = () => inlineDirty || Boolean(editor && get(editor).dirty);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    setNavigationGuard(() => !dirty() || window.confirm('Уйти со страницы и потерять несохранённые изменения?'));
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      leaving = false;
      setNavigationGuard(null);
      narrow.removeEventListener('change', fitViewport);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  });

  async function backToAdmin() {
    if (leaving) return;
    if (editor && $editor?.dirty && !$editor.error) {
      leaving = true;
      const saved = await editor.flush();
      if (!leaving) return; // Страница уже закрыта другим переходом.
      leaving = false;
      if (!saved) return;
    }
    // При повторном выходе после ошибки сработает защита несохранённых правок.
    navigate(pagesPath);
  }

  function download() {
    if (!record || !$editor) return;
    const { kind, key, locale } = record;
    const { title, document } = $editor.history;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ kind, key, locale, title, document }, null, 2)], {
      type: 'application/json',
    }));
    const anchor = window.document.createElement('a');
    anchor.download = `${key}-${locale}.json`;
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function reloadLatest() {
    if (!editor || reloading) return;
    reloading = true;
    reloadError = '';
    try {
      const latest = await api.get<DocumentRecord>(endpoint);
      editor.reload(latest);
      record = latest;
    } catch (cause) {
      reloadError = message(cause);
    } finally {
      reloading = false;
    }
  }
</script>

{#snippet backButton()}
  <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary"
    disabled={leaving || reloading || $editor?.publishing} onclick={backToAdmin}>
    <span aria-hidden="true">←&nbsp;</span>Назад в админку
  </button>
{/snippet}

{#if !canEdit}
  <div class="adm-actions">{@render backButton()}</div>
  <p class="adm-error" role="alert">У вас нет доступа к страницам конструктора.</p>
{:else if loadError}
  <p class="adm-error" role="alert">{loadError}</p>
  <div class="adm-actions">
    {@render backButton()}
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { loadError = ''; loadAttempt++; }}>
      Повторить
    </button>
  </div>
{:else if editor && $editor && record && catalog}
  <div class="editor">
    <Toolbar {backButton} title={$editor.history.title} titleError={$editor.error?.fields?.title}
      locale={record.locale} url={publicPath(record, catalog, slug)}
      state={inlineDirty && $editor.state === 'saved' ? 'dirty' : $editor.state} dirty={inlineDirty || $editor.dirty}
      revision={$editor.revision} publishedRevision={$editor.publishedRevision} publishing={$editor.publishing}
      {disabled} {canPublish} {width} canUndo={Boolean($editor.history.past.length)} canRedo={Boolean($editor.history.future.length)}
      onwidth={(value) => { widthChosen = true; width = value; }} ontitle={(title) => editor?.rename(title)} onblur={() => editor?.endEdit()}
      onundo={() => editor?.undo()} onredo={() => editor?.redo()} onsave={() => { void editor?.flush(); }}
      onpublish={() => { if (canPublish) void editor?.publish(); }} />

    {#if $editor.error || reloadError}
      <section class="error-card" aria-label="Ошибка сохранения или публикации">
        <p class="adm-error" role="alert">{reloadError || $editor.error?.message}</p>
        {#if $editor.state === 'conflict'}
          <p class="adm-notice">Скачайте свой черновик, чтобы сохранить правки, перед загрузкой актуальной версии.</p>
          <div class="adm-actions">
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={download}>Скачать локальный JSON</button>
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={reloading} onclick={reloadLatest}>
              {reloading ? 'Загружаем версию…' : 'Загрузить актуальную версию'}
            </button>
          </div>
        {:else if $editor.error?.fields}
          <ul class="error-list">
            {#each Array.from(new Set(Object.values($editor.error.fields))) as error (error)}
              <li>{error}</li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    {#key record}
      <Workspace {editor} history={$editor.history} catalog={catalog.blocks} endpoint={`${endpoint}/preview`}
        title={$editor.history.title} locale={record.locale} errors={$editor.error?.fields} oninlinedirty={(value) => { inlineDirty = value; }}
        {width} {disabled} {slug} showPreview={record.kind === 'page' || Boolean(slug)}>
        {#snippet samples()}
          {#if record?.kind === 'template'}
            <Samples target={record.key} locale={record.locale} bind:slug />
          {/if}
        {/snippet}
      </Workspace>
    {/key}
  </div>
{:else}
  <div class="adm-actions">{@render backButton()}</div>
  <p class="adm-notice" role="status">Загружаем страницу…</p>
{/if}

<style>
  .editor {
    display: grid;
    gap: var(--space-12);
  }

  .error-card {
    border: 1px solid var(--line);
    border-radius: var(--radius-button);
    background: var(--bg);
    min-width: 0;
    display: grid;
    gap: var(--space-8);
    padding: var(--space-12);
    overflow-wrap: anywhere;
  }

  .error-list { margin: 0; }
</style>
