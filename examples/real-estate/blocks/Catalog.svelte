<script lang="ts">
  import type { BuilderNavigation } from '../../../packages/theme-kit/src/index.ts';
  import type { PropertyCard } from '../data.ts';

  let { data, navigation, locale, props }: {
    data: { cards: PropertyCard[]; city: string; page: number; pages: number };
    navigation: BuilderNavigation;
    locale: string;
    props: { details?: boolean };
  } = $props();
  const en = $derived(locale === 'en');
  const price = $derived(new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
  }));

  function link(page: number) {
    const query = new URLSearchParams(navigation.preserved);
    if (data.city) query.set(navigation.prefix + 'city', data.city);
    if (page > 1) query.set(navigation.prefix + 'page', String(page));
    return '?' + query.toString();
  }
</script>

<div class="zv-grid zv-grid--wide cards-grid plain-archive">
  {#each data.cards as card (card.slug)}
    <article class="zv-card info-card">
      <h2 class="zv-h3">
        {#if props.details}
          <a href={`${locale === navigation.defaultLocale ? '' : '/' + locale}/properties/${encodeURIComponent(card.slug)}`}>{card.title}</a>
        {:else}
          {card.title}
        {/if}
      </h2>
      <p>{price.format(card.price)}</p>
    </article>
  {:else}
    <p class="zv-empty empty-archive">{en ? 'No properties available.' : 'Сейчас нет доступных квартир.'}</p>
  {/each}
</div>
{#if data.pages > 1}
  <nav class="zv-row" aria-label={en ? 'Catalog pages' : 'Страницы каталога'}>
    {#if data.page > 1}
      <a class="zv-link" href={link(data.page - 1)}>{en ? 'Previous' : 'Назад'}</a>
    {/if}
    <span>{data.page} / {data.pages}</span>
    {#if data.page < data.pages}
      <a class="zv-link" href={link(data.page + 1)}>{en ? 'Next' : 'Далее'}</a>
    {/if}
  </nav>
{/if}
