<script lang="ts">
  import type { Component } from 'svelte';
  import type { BuilderBlockProps, BuilderRenderNode } from './index.ts';
  import FallbackBlock from './FallbackBlock.svelte';

  export let roots: readonly BuilderRenderNode[];
  export let registry: Record<string, Component<BuilderBlockProps>>;
  export let locale: string;
  export let assetBase: string;
</script>

{#snippet content(node: BuilderRenderNode)}
  {@const BlockComponent = Object.hasOwn(registry, node.type) ? registry[node.type] : undefined}
  {#if BlockComponent}
    <svelte:component this={BlockComponent} props={node.props} data={node.data} {locale} {assetBase} />
    {#if node.children}
      {@render tree(node.children)}
    {/if}
  {:else}
    <FallbackBlock type={node.type} {locale} />
  {/if}
{/snippet}

{#snippet tree(nodes: readonly BuilderRenderNode[])}
  {#each nodes as node}
    {#if node.id}
      <div data-builder-id={node.id}>{@render content(node)}</div>
    {:else}
      {@render content(node)}
    {/if}
  {/each}
{/snippet}

{@render tree(roots)}
