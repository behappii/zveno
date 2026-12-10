<script lang="ts">
  import { safeUrl, textValue } from '../../../theme-kit/src/index';
  export let props: Record<string, unknown>;
  $: secondaryHref = safeUrl(props.secondaryHref, '');
</script>
<section class="plain-hero">
  {#if props.eyebrow}<p class="plain-meta">{textValue(props.eyebrow)}</p>{/if}
  <h2 class="t-title-card-lg">{textValue(props.title)}</h2>
  {#if props.text}<p>{textValue(props.text)}</p>{/if}
  {#if props.primaryLabel}<a class="plain-button" href={safeUrl(props.primaryHref)}>{textValue(props.primaryLabel)}</a>{/if}
  {#if props.secondaryLabel && secondaryHref}<a href={secondaryHref}>{textValue(props.secondaryLabel)}</a>{/if}
</section>
