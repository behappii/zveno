<script lang="ts">
  import { textValue } from '../../../packages/theme-kit/src/index';
  import CardIcon from './CardIcon.svelte';
  export let props: Record<string, unknown>;
  export let locale: string;

  type Card = { label?: unknown; title?: unknown; text?: unknown; dark?: unknown; code?: unknown; icon?: string };
  $: items = Array.isArray(props.items) ? props.items as Card[] : [];
</script>

<section class="cards-section" class:inset={props.inset === true} class:roadmap={props.layout === 'roadmap'} id={typeof props.id === 'string' ? props.id : undefined} lang={locale}>
  {#if props.eyebrow}<p class="eyebrow">{textValue(props.eyebrow)}</p>{/if}
  {#if props.title}<h2>{textValue(props.title)}</h2>{/if}
  {#if props.intro}<p class="section-intro">{textValue(props.intro)}</p>{/if}
  <div class="cards-grid">
    {#each items as item}
      <article class:dark-card={item.dark === true} class="info-card">
        {#if item.icon}<CardIcon name={item.icon} />{/if}
        {#if item.label}<span class="card-label">{textValue(item.label)}</span>{/if}
        {#if item.title}<h3>{textValue(item.title)}</h3>{/if}
        {#if item.text}<p>{textValue(item.text)}</p>{/if}
        {#if item.code}<pre><code>{textValue(item.code)}</code></pre>{/if}
      </article>
    {/each}
  </div>
</section>
