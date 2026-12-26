<script lang="ts">
  import type { Component } from 'svelte';
  import type { Block } from './index';
  import FallbackBlock from './FallbackBlock.svelte';

  export let blocks: readonly (Block & { previewId?: string })[] = [];
  export let registry: Record<string, Component<{
    props: Record<string, unknown>;
    locale: string;
    assetBase: string;
  }>> = {};
  export let locale = 'ru';
  export let assetBase = '';
  // Текущие версии блоков, которые сообщает владелец блоков; без записи рисуется только версия 1.
  export let versions: Record<string, number> = {};
</script>

{#snippet content(block: Block)}
  {@const BlockComponent = Object.hasOwn(registry, block.type) ? registry[block.type] : undefined}
  {#if BlockComponent && block.version >= 1 && block.version <= (Object.hasOwn(versions, block.type) ? versions[block.type] : 1)}
    <svelte:component this={BlockComponent} props={block.props} {locale} {assetBase} />
  {:else}
    <FallbackBlock type={block.type} {locale} />
  {/if}
{/snippet}

{#each blocks as block}
  {#if block.previewId}
    <div data-builder-id={block.previewId}>{@render content(block)}</div>
  {:else}
    {@render content(block)}
  {/if}
{/each}
