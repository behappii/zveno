<script lang="ts">
  import { builderComponents } from 'virtual:zveno-registry';
  import BuilderTree from '../../../packages/theme-kit/src/BuilderTree.svelte';
  import type { TemplateProps } from '../../../packages/theme-kit/src/index.ts';

  export let props: TemplateProps;
  $: title = props.builderPage?.title ?? props.entry?.title ?? props.site.name;
</script>

<svelte:head>
  <link rel="stylesheet" href={`${props.assetBase}/builder.css`} />
</svelte:head>

<article data-template="builder/page">
  <h1>{title}</h1>
  <BuilderTree roots={props.builderPage?.roots ?? []} registry={builderComponents} locale={props.locale} assetBase={props.assetBase} />
</article>
