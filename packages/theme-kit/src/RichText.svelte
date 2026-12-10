<script lang="ts">
  import type { RichTextNode } from './index';
  import RichTextLeaf from './RichTextLeaf.svelte';

  export let nodes: readonly RichTextNode[] = [];
  export let depth = 0;
</script>

<!-- Same limit as the server validator (the root doc is depth 0, the deepest node 32). -->
{#if depth <= 32}
  {#each nodes as node}
    {#if node.type === 'text'}
      <RichTextLeaf text={typeof node.text === 'string' ? node.text : ''} marks={node.marks ?? []} />
    {:else if node.type === 'paragraph'}
      <p><svelte:self nodes={node.content ?? []} depth={depth + 1} /></p>
    {:else if node.type === 'heading'}
      {#if node.attrs?.level === 3}
        <h3><svelte:self nodes={node.content ?? []} depth={depth + 1} /></h3>
      {:else}
        <h2><svelte:self nodes={node.content ?? []} depth={depth + 1} /></h2>
      {/if}
    {:else if node.type === 'bulletList'}
      <ul><svelte:self nodes={node.content ?? []} depth={depth + 1} /></ul>
    {:else if node.type === 'orderedList'}
      <ol><svelte:self nodes={node.content ?? []} depth={depth + 1} /></ol>
    {:else if node.type === 'listItem'}
      <li><svelte:self nodes={node.content ?? []} depth={depth + 1} /></li>
    {:else if node.type === 'blockquote'}
      <blockquote><svelte:self nodes={node.content ?? []} depth={depth + 1} /></blockquote>
    {:else if node.type === 'definitionList'}
      <dl><svelte:self nodes={node.content ?? []} depth={depth + 1} /></dl>
    {:else if node.type === 'definitionTerm'}
      <dt><svelte:self nodes={node.content ?? []} depth={depth + 1} /></dt>
    {:else if node.type === 'definitionDescription'}
      <dd><svelte:self nodes={node.content ?? []} depth={depth + 1} /></dd>
    {:else if node.type === 'hardBreak'}
      <br />
    {:else if node.type === 'doc'}
      <svelte:self nodes={node.content ?? []} depth={depth + 1} />
    {:else if node.text}
      {node.text}
    {/if}
  {/each}
{/if}
