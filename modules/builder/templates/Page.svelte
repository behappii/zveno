<script lang="ts">
  import { builderComponents } from 'virtual:zveno-registry';
  import BuilderTree from '@zveno/theme-kit/BuilderTree.svelte';
  import type { TemplateProps } from '@zveno/theme-kit';

  export let props: TemplateProps;
  $: title = props.builderPage?.title ?? props.entry?.title ?? props.site.name;
</script>

<svelte:head>
  <link rel="stylesheet" href={`${props.moduleAssetBase ?? props.assetBase}/builder.css`} />
</svelte:head>

<article data-template="builder/page">
  <h1>{title}</h1>
  <BuilderTree roots={props.builderPage?.roots ?? []} registry={builderComponents} locale={props.locale} assetBase={props.assetBase} />
</article>
