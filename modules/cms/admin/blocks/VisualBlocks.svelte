<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { api, ApiFailure, Segmented } from '../../../../packages/admin/src/kit/index.ts';
  import Workspace from '../../../../packages/admin/src/kit/builder/Workspace.svelte';
  import type { Width } from '../../../../packages/admin/src/kit/builder/commands.ts';
  import type { CatalogItem } from '../../../../packages/block-kit/src/catalog.ts';
  import { createCanvasSession } from '../lib/canvas.ts';
  import type { VisualEntryContext } from '../lib/types.ts';

  let { entry, title, slug, data, blocks, errors, busy, dirty, failure, notice, onchange, onclose, onsave, onpublish }: VisualEntryContext = $props();
  let dialog: HTMLDialogElement;
  let editor = $state.raw<ReturnType<typeof createCanvasSession>>();
  let catalog = $state.raw<CatalogItem[]>();
  let loadError = $state('');
  let loadedRevision: string | undefined;
  const widths = ['390', '768', '1280'].map((value) => ({ value, label: value + ' px' }));
  let width = $state<Width>('768');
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
    if (window.matchMedia('(max-width: 720px)').matches) width = '390';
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
    <div class="adm-actions controls">
      <Segmented label="Ширина предпросмотра" items={widths} value={width} onchange={(value) => { width = value as Width; }} />
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy || !$editor.past.length}
        onclick={() => editor?.undo()}>Отменить</button>
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy || !$editor.future.length}
        onclick={() => editor?.redo()}>Повторить</button>
    </div>
    {#key editor}
      <Workspace {editor} history={$editor} {catalog} {title} {slug} {data} {width} locale={entry.locale} disabled={busy}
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
    padding: var(--space-12);
    background: var(--bg-soft);
    color: var(--ink);
  }

  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-12);
  }

  h1 { margin: 0; overflow-wrap: anywhere; }
  .controls { margin-block: var(--space-12); }
</style>
