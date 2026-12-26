<script lang="ts">
  import { ApiFailure, api } from '../../../packages/admin/src/kit/index';

  type Sample = { slug: string; label: string };
  let { target, locale, slug = $bindable() }: { target: string; locale: string; slug?: string } = $props();

  let samples = $state<Sample[]>();
  let error = $state('');
  let reload = $state(0);

  $effect(() => {
    reload;
    const url = `/api/builder/targets/${target}/samples?locale=${encodeURIComponent(locale)}`;
    let active = true;
    samples = undefined;
    error = '';
    api.get<{ samples: Sample[] }>(url).then(result => {
      if (!active) return;
      samples = result.samples;
      if (!samples.some(item => item.slug === slug)) slug = samples[0]?.slug;
    }).catch(cause => {
      if (!active) return;
      slug = undefined;
      error = cause instanceof ApiFailure ? cause.message : 'Не удалось загрузить список объектов.';
    });
    return () => { active = false; };
  });
</script>

<div class="samples">
  {#if error}
    <p class="adm-error" role="alert">{error}</p>
  {:else if !samples}
    <p class="adm-notice" role="status">Загружаем объекты…</p>
  {:else if !samples.length}
    <p class="adm-notice" role="status">Нет опубликованных объектов для предпросмотра.</p>
  {:else}
    <label class="zv-field">
      Объект для предпросмотра
      <select class="zv-input" bind:value={slug}>
        {#each samples as sample (sample.slug)}
          <option value={sample.slug}>{sample.label}</option>
        {/each}
      </select>
    </label>
  {/if}
  <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={!samples && !error}
    onclick={() => reload++}>Обновить список</button>
</div>

<style>
  .samples {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: var(--space-12);
  }
  label, p { min-width: 0; flex: 1 1 50%; }
</style>
