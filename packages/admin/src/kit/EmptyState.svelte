<script lang="ts">
  import type { Snippet } from 'svelte';
  import markUrl from '../../../../design/zveno-mark-muted.svg';

  let { title, text, children }: { title: string; text: string; children?: Snippet } = $props();
</script>

<div class="zv-empty">
  <img src={markUrl} width="56" height="56" alt="" />
  <div class="zv-empty__title">{title}</div>
  <div class="zv-empty__text">{text}</div>
  {#if children}{@render children()}{/if}
</div>
