<script lang="ts">
  import Blocks from '../../../theme-kit/src/Blocks.svelte';
  import { blockComponents } from 'virtual:zveno-registry';
  import { textValue, type TemplateProps } from '../../../theme-kit/src/index';
  export let props: TemplateProps;
  $: allBlocks = props.entry?.blocks ?? [];
  $: page = props.entry?.type === 'page' ? props.entry : null;
  $: hero = page?.slug === 'home'
    ? allBlocks.find((block) => block.type === 'hero' || block.type === 'cms/hero')
    : undefined;
  $: contentBlocks = hero ? allBlocks.filter((block) => block !== hero) : allBlocks;
  $: isAboutPage = page?.slug === 'about';
</script>

{#if hero}
  <Blocks blocks={[hero]} registry={blockComponents} locale={props.locale} assetBase={props.assetBase} versions={props.blockVersions ?? {}} />
  <Blocks blocks={contentBlocks} registry={blockComponents} locale={props.locale} assetBase={props.assetBase} versions={props.blockVersions ?? {}} />
{:else}
  <article data-template="theme/cms/page" class:about-page={isAboutPage}>
    <div class:about-heading={isAboutPage}>
    <h1>{props.entry?.title}</h1>
    {#if props.entry?.data.subtitle}<p class="lead">{textValue(props.entry.data.subtitle)}</p>{/if}
    </div>
    <Blocks blocks={contentBlocks} registry={blockComponents} locale={props.locale} assetBase={props.assetBase} versions={props.blockVersions ?? {}} />
  </article>
{/if}
