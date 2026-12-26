<script lang="ts">
  import type { Snippet } from 'svelte';
  import { api, can } from '../../../packages/admin/src/kit/index';
  import EntryPage from './EntryPage.svelte';
  import type { EntryDetails, EntrySidebarContext, VisualEntryContext } from './lib/types';
  import RevisionsPanel from './RevisionsPanel.svelte';
  import TermPicker from './TermPicker.svelte';
  import AdvancedSeoFields from './AdvancedSeoFields.svelte';
  import TranslationsPanel from './TranslationsPanel.svelte';

  let { params, visualEditor }: {
    params: Record<string, string>;
    visualEditor?: Snippet<[VisualEntryContext]>;
  } = $props();

  async function restore({ entry, canEdit, busy, dirty, updateEntry }: EntrySidebarContext, revisionId: number) {
    if (!canEdit || busy || (dirty && !window.confirm('Есть несохранённые изменения. Восстановить версию без сохранения?'))) return;
    const { id, updatedAt } = entry;
    await updateEntry(
      () => api.post<EntryDetails>(`/api/cms/entries/${id}/revisions/${revisionId}/restore`, { expectedUpdatedAt: updatedAt }),
      'Версия восстановлена',
    );
  }
</script>

<EntryPage {params} {visualEditor}>
  {#snippet sidebar(context)}
    {#if context.canEdit && can(context.user, 'revisions.read')}
      {#key context.entry.id}
        <RevisionsPanel
          entryId={context.entry.id}
          savedAt={context.entry.updatedAt}
          busy={context.busy}
          restore={(id) => restore(context, id)}
        />
      {/key}
    {/if}
    <TranslationsPanel {context} />
  {/snippet}
  {#snippet termPicker(context)}
    <TermPicker {...context} />
  {/snippet}
  {#snippet advancedSeo(context)}
    <AdvancedSeoFields {...context} />
  {/snippet}
</EntryPage>
