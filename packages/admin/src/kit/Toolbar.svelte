<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<div class="zv-toolbar">
  <h1>{title}</h1>
  {#if children}<div class="zv-toolbar__actions">{@render children()}</div>{/if}
</div>
