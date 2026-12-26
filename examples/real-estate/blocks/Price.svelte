<script lang="ts">
  let { data, locale }: { data: { price: number }; locale: string } = $props();
  const price = $derived(new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
  }));
</script>

<p class="zv-h2">{price.format(data.price)}</p>
