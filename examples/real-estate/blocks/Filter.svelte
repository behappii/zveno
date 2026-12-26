<script lang="ts">
  import type { BuilderNavigation } from '../../../packages/theme-kit/src/index.ts';

  let { navigation, data, locale }: {
    navigation: BuilderNavigation;
    data: { city: string };
    locale: string;
  } = $props();
  const en = $derived(locale === 'en');
</script>

<form method="get">
  <fieldset disabled={navigation.preview} class="zv-row">
    <legend>{en ? 'City' : 'Город'}</legend>
    {#each Object.entries(navigation.preserved) as [name, value]}
      <input type="hidden" {name} {value} />
    {/each}
    <select name={navigation.prefix + 'city'} aria-label={en ? 'City' : 'Город'} class="zv-input">
      <option value="" selected={!data.city}>{en ? 'All cities' : 'Все города'}</option>
      <option value="sea" selected={data.city === 'sea'}>{en ? 'Vladivostok' : 'Владивосток'}</option>
      <option value="park" selected={data.city === 'park'}>{en ? 'Ussuriysk' : 'Уссурийск'}</option>
    </select>
    <button class="zv-btn zv-btn--admin zv-btn--primary" type="submit">{en ? 'Find homes' : 'Показать квартиры'}</button>
  </fieldset>
</form>
