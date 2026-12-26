<script lang="ts">
  import EntryPage from './EntryPage.svelte';
  import VisualBlocks from './blocks/VisualBlocks.svelte';

  let { params }: { params: Record<string, string> } = $props();
</script>

<EntryPage {params}>
  {#snippet visualEditor(context)}
    <VisualBlocks {...context} />
  {/snippet}
</EntryPage>
