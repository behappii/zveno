<script lang="ts">
  import Blocks from '../../../packages/theme-kit/src/Blocks.svelte';
  import { blockComponents } from 'virtual:zveno-registry';
  import type { TemplateProps } from '../../../packages/theme-kit/src/index';
  export let props: TemplateProps;
</script>

<article data-template="cms/page-default">
  <h1>{props.entry?.title}</h1>
  <Blocks blocks={props.entry?.blocks ?? []} registry={blockComponents} locale={props.locale} versions={props.blockVersions ?? {}} />
</article>
