<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import { api, ApiFailure } from '../../../../packages/admin/src/kit/index.ts';
  import Workspace from '../../../../packages/admin/src/kit/builder/Workspace.svelte';
  import ViewControls from '../../../../packages/admin/src/kit/builder/ViewControls.svelte';
  import { createView } from '../../../../packages/admin/src/kit/builder/view.ts';
  import type { CatalogItem } from '../../../../packages/block-kit/src/catalog.ts';
  import type { StoredBlock } from '../lib/blocks.ts';
  import { createCanvasSession } from '../lib/canvas.ts';
  import type { EntryDetails } from '../lib/types.ts';

  let { entry, type, title, slug, data, locale, blocks, errors, disabled, showPreview, onchange, oninlinedirty, toolbar, preview }: {
    entry: EntryDetails | null;
    type: string;
    title: string;
    slug: string;
    data: Record<string, unknown>;
    locale: string;
    blocks: StoredBlock[];
    errors: Record<string, string>;
    disabled: boolean;
    showPreview: boolean;
    onchange: (blocks: StoredBlock[]) => void;
    oninlinedirty: (value: boolean) => void;
    toolbar: Snippet<[Snippet]>;
    preview?: Snippet;
  } = $props();

  let editor = $state.raw<ReturnType<typeof createCanvasSession>>();
  let catalog = $state.raw<CatalogItem[]>();
  let loadError = $state('');
  const view = createView();
  let accepted: string | undefined;
  const endpoint = $derived(entry ? `/api/cms/entries/${entry.id}/preview` : `/api/cms/preview/${type}`);
  const fieldErrors = $derived(Object.fromEntries(Object.entries(errors)
    .map(([key, value]) => [key.replace(/^blocks\./, 'document.roots.'), value])));

  async function load() {
    loadError = '';
    try {
      const available = (await api.get<{ blocks: CatalogItem[] }>('/api/cms/canvas')).blocks;
      catalog = available;
      accepted = entry?.updatedAt;
      editor = createCanvasSession(
        $state.snapshot(blocks), new Map(available.map((item) => [item.key, item])),
        (next) => onchange(next), () => disabled,
      );
    } catch (error) {
      loadError = error instanceof ApiFailure ? error.message : 'Не удалось загрузить блоки.';
    }
  }

  onMount(() => { void load(); });

  $effect(() => {
    if (entry && editor && accepted !== entry.updatedAt) {
      accepted = entry.updatedAt;
      editor.acceptSaved($state.snapshot(entry.blocks));
    }
  });
</script>

{#snippet viewControls()}
  {#if $editor}
    <ViewControls {view} {preview} canUndo={!disabled && Boolean($editor.past.length)}
      canRedo={!disabled && Boolean($editor.future.length)} onundo={() => editor?.undo()} onredo={() => editor?.redo()} />
  {/if}
{/snippet}

{@render toolbar(viewControls)}

{#if loadError}
  <div class="state">
    <p class="adm-error" role="alert">{loadError}</p>
    <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={load}>Повторить</button>
  </div>
{:else if catalog && editor && $editor}
  <Workspace {editor} history={$editor} {catalog} {title} {slug} {data} {view} {locale} {disabled}
    {endpoint} {showPreview} previewLocale={entry ? undefined : locale} errors={fieldErrors} {oninlinedirty} flat />
{:else}
  <div class="state">
    <p class="adm-loading" role="status">Загружаем блоки…</p>
  </div>
{/if}

<style>
  .state {
    display: grid;
    flex: 1;
    align-content: safe center;
    justify-items: center;
    gap: var(--space-12);
    overflow: auto;
    padding: var(--space-12);
  }
</style>
