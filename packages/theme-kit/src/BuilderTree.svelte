<script lang="ts">
  import type { Component } from 'svelte';
  import { isLayoutBlock } from '../../block-kit/src/layout.ts';
  import type { BuilderBlockProps, BuilderRenderNode } from './index.ts';
  import FallbackBlock from './FallbackBlock.svelte';

  export let roots: readonly BuilderRenderNode[];
  export let registry: Record<string, Component<BuilderBlockProps>>;
  export let locale: string;
  export let assetBase: string;

  const diagnostics = {
    en: { 'missing-provider': 'Block module is disconnected.', 'unsupported-version': 'Block version is unsupported.' },
    ru: { 'missing-provider': 'Модуль блока не подключён.', 'unsupported-version': 'Версия блока не поддерживается.' },
  };

  function classes(node: BuilderRenderNode) {
    const { gap, align, tone } = node.style ?? {};
    return [
      isLayoutBlock(node.type) && `zv-builder-${node.type.slice('builder/'.length)}`,
      gap && `zv-builder-gap--${gap}`,
      align && `zv-builder-align--${align}`,
      tone && `zv-builder-tone--${tone}`,
    ].filter(Boolean).join(' ');
  }
</script>

{#snippet content(node: BuilderRenderNode)}
  {@const BlockComponent = Object.hasOwn(registry, node.type) ? registry[node.type] : undefined}
  {#if node.diagnostic}
    <p class="block-fallback"><code>{node.type}</code>. {diagnostics[locale === 'en' ? 'en' : 'ru'][node.diagnostic]}</p>
  {:else if BlockComponent}
    <svelte:component this={BlockComponent} props={node.props} data={node.data} navigation={node.navigation} {locale} {assetBase} />
    {#if node.children}
      {@render tree(node.children)}
    {/if}
  {:else}
    <FallbackBlock type={node.type} {locale} />
  {/if}
{/snippet}

{#snippet tree(nodes: readonly BuilderRenderNode[])}
  {#each nodes as node}
    {@const className = classes(node)}
    {#if !node.diagnostic && isLayoutBlock(node.type) && Object.hasOwn(registry, node.type)}
      <svelte:component this={registry[node.type]} props={node.props} data={node.data} {locale} {assetBase}
        layout={{ type: node.type, class: className, id: node.id }}>
        {@render tree(node.children ?? [])}
      </svelte:component>
    {:else if node.id || className}
      <div data-builder-id={node.id} class={className || undefined}>{@render content(node)}</div>
    {:else}
      {@render content(node)}
    {/if}
  {/each}
{/snippet}

{@render tree(roots)}
