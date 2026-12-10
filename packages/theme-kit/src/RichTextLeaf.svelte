<script lang="ts">
  import { safeLinkUrl, type RichTextMark } from './index';
  export let text: string;
  export let marks: readonly RichTextMark[] = [];
  export let depth = 0;
  $: mark = marks[0];
</script>

{#if !mark || depth > 3}
  {text}
{:else if mark.type === 'bold'}
  <strong><svelte:self {text} marks={marks.slice(1)} depth={depth + 1} /></strong>
{:else if mark.type === 'italic'}
  <em><svelte:self {text} marks={marks.slice(1)} depth={depth + 1} /></em>
{:else if mark.type === 'link'}
  <a href={safeLinkUrl(mark.attrs?.href)}><svelte:self {text} marks={marks.slice(1)} depth={depth + 1} /></a>
{:else}
  <svelte:self {text} marks={marks.slice(1)} depth={depth + 1} />
{/if}
