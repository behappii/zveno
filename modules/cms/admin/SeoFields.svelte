<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Field } from '../../../packages/admin/src/kit/index';
  import type { EntryDetails, EntrySeoContext } from './lib/types';

  let { title, excerpt, path, seo = $bindable(), errors, disabled, extra }: {
    title: string;
    path: string;
    excerpt: unknown;
    seo: EntryDetails['seo'];
    errors: Record<string, string>;
    disabled: boolean;
    extra?: Snippet<[EntrySeoContext]>;
  } = $props();

  function setSeo(values: Partial<EntryDetails['seo']>) {
    seo = { ...seo, ...values };
  }
</script>
<section class="zv-panel">
  <div class="zv-panel__head"><h2>{extra ? 'Поиск и соцсети' : 'Поисковая выдача'}</h2></div>
  <p class="zv-count">По умолчанию используем заголовок материала и анонс или описание сайта.</p>
  <Field label="Заголовок для поиска" value={seo.title ?? ''} onvalue={(value) => { setSeo({ title: String(value) }); }} {disabled} error={errors['seo.title']} />
  <Field label="Описание для поиска" type="textarea" value={seo.description ?? ''} onvalue={(value) => { setSeo({ description: String(value) }); }} {disabled} error={errors['seo.description']} />
  <div class="search-preview" role="group" aria-label="Вид в поиске">
    <h3 class="t-admin-caption">Вид в поиске</h3>
    <small>{window.location.host}{path}</small>
    <strong>{seo.title?.trim() || title || 'Заголовок материала'}</strong>
    <p>{seo.description?.trim() || (typeof excerpt === 'string' && excerpt.trim()) || 'Описание сайта'}</p>
  </div>
  {@render extra?.({ seo, errors, disabled, setSeo })}
</section>

<style>
  .search-preview { display: grid; gap: var(--space-4); overflow-wrap: anywhere; }
  .search-preview strong { color: var(--blue); font-weight: 500; }
  .search-preview p, .search-preview small { margin: 0; color: var(--ink-2); }
  .search-preview p { display: -webkit-box; line-clamp: 3; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
</style>
