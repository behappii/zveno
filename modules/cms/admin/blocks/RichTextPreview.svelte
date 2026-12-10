<script lang="ts">
  import { richTextSummary } from '../lib/blocks';

  let { label, doc }: { label: string; doc: unknown } = $props();
</script>

<div class="zv-field">
  {label}
  <p class="adm-rich-preview">{richTextSummary(doc) || 'Пусто'}</p>
</div>
