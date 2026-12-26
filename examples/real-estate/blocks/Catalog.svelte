<script lang="ts">
  import type { PropertyCard } from '../data.ts';

  let { data, locale }: { data: { cards: PropertyCard[] }; locale: string } = $props();
  const price = $derived(new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
  }));
</script>

<div class="zv-grid zv-grid--wide cards-grid plain-archive">
  {#each data.cards as card (card.slug)}
    <article class="zv-card info-card">
      <h2 class="zv-h3">{card.title}</h2>
      <p>{price.format(card.price)}</p>
    </article>
  {:else}
    <p class="zv-empty empty-archive">{locale === 'en' ? 'No properties available.' : 'Сейчас нет доступных квартир.'}</p>
  {/each}
</div>
