<script lang="ts">
  import EditorialEntryPage from './EditorialEntryPage.svelte';

  let { params }: { params: Record<string, string> } = $props();
</script>

<EditorialEntryPage {params}>
  {#snippet visualEditor(context)}
    {#await import('./blocks/VisualBlocks.svelte')}
      <p class="adm-loading" role="status">Загружаем редактор…</p>
    {:then visual}
      <visual.default {...context} />
    {:catch}
      <p class="adm-error" role="alert">Не удалось загрузить визуальный редактор.</p>
      <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" onclick={context.onclose}>
        Вернуться к записи
      </button>
    {/await}
  {/snippet}
</EditorialEntryPage>
