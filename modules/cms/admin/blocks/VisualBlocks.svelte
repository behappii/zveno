<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { api, ApiFailure } from '../../../../packages/admin/src/kit/index.ts';
  import Workspace from '../../../../packages/admin/src/kit/builder/Workspace.svelte';
  import ViewControls from '../../../../packages/admin/src/kit/builder/ViewControls.svelte';
  import { createView } from '../../../../packages/admin/src/kit/builder/view.ts';
  import type { CatalogItem } from '../../../../packages/block-kit/src/catalog.ts';
  import { createCanvasSession } from '../lib/canvas.ts';
  import type { VisualEntryContext } from '../lib/types.ts';

  let { entry, title, slug, data, blocks, errors, busy, dirty, failure, notice, onchange, onclose, onsave, onpublish }: VisualEntryContext = $props();
  let dialog: HTMLDialogElement;
  let editor = $state.raw<ReturnType<typeof createCanvasSession>>();
  let catalog = $state.raw<CatalogItem[]>();
  let loadError = $state('');
  let loadedRevision: string | undefined;
  const view = createView();
  const fieldErrors = $derived(Object.fromEntries(Object.entries(errors)
    .map(([key, value]) => [key.replace(/^blocks\./, 'document.roots.'), value])));

  async function load() {
    loadError = '';
    try {
      catalog = (await api.get<{ blocks: CatalogItem[] }>('/api/cms/canvas')).blocks;
    } catch (error) {
      loadError = error instanceof ApiFailure ? error.message : 'Не удалось загрузить блоки.';
    }
  }

  onMount(() => {
    const active = dialog;
    active.showModal();
    void load();
    return () => active.close();
  });

  // Refresh from the server only after the CMS form accepts a new revision.
  // Local edits already update that form synchronously through onchange.
  $effect(() => {
    const available = catalog;
    if (!available || loadedRevision === entry.updatedAt) return;
    loadedRevision = entry.updatedAt;
    editor = untrack(() => createCanvasSession(
      $state.snapshot(blocks), new Map(available.map((item) => [item.key, item])), (next) => onchange(next),
    ));
  });
</script>

<dialog bind:this={dialog} aria-labelledby="visual-editor-title" {onclose}>
  <header>
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => dialog.close()}>
      ← Обычный редактор
    </button>
    <h1 class="t-admin-h2" id="visual-editor-title">{title || 'Визуальный редактор'}</h1>
    {#if $editor}
      <ViewControls {view} canUndo={!busy && Boolean($editor.past.length)} canRedo={!busy && Boolean($editor.future.length)}
        onundo={() => editor?.undo()} onredo={() => editor?.redo()} />
    {/if}
    <div class="adm-actions">
      <span role="status">{busy ? 'Сохраняем…' : dirty ? 'Есть несохранённые изменения' : notice ?? ''}</span>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy || !dirty} onclick={onsave}>
        Сохранить
      </button>
      {#if onpublish}
        <button class="zv-btn zv-btn--admin zv-btn--primary" type="button"
          disabled={busy || (!dirty && !entry.hasUnpublishedChanges && entry.status === 'published')} onclick={onpublish}>
          Опубликовать
        </button>
      {/if}
    </div>
  </header>
  {#if failure}
    <p class="adm-error" role="alert">{failure}</p>
    {#each Array.from(new Set(Object.values(errors))) as error (error)}
      <p class="adm-error">{error}</p>
    {/each}
  {/if}
  {#if loadError}
    <p class="adm-error" role="alert">{loadError}</p>
    <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={load}>Повторить</button>
  {:else if catalog && editor && $editor}
    {#key editor}
      <Workspace {editor} history={$editor} {catalog} {title} {slug} {data} {view} locale={entry.locale} disabled={busy}
        endpoint={`/api/cms/entries/${entry.id}/preview`} errors={fieldErrors} flat />
    {/key}
  {:else}
    <p class="adm-loading" role="status">Загружаем блоки…</p>
  {/if}
</dialog>

<style>
  dialog {
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    box-sizing: border-box;
    border: 0;
    margin: 0;
    padding: 0;
    background: var(--bg-soft);
    color: var(--ink);
  }

  dialog[open] { display: flex; flex-direction: column; }
  header {
    padding: var(--space-8);
    background: var(--bg);
    border-bottom: 1px solid var(--line);
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-8);
  }

  h1 { margin: 0; flex: 1 1 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  [role="status"] { font-size: 13px; }
  @media (max-width: 660px) {
    header { gap: var(--space-4); padding-block: var(--space-4); }
    .adm-actions { width: 100%; gap: var(--space-4); justify-content: end; }
    .zv-btn { padding-inline: var(--space-8); font-size: 13px; }
    [role="status"] { flex: 1; font-size: 12px; }
  }
</style>
