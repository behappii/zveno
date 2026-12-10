<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Field } from '../../../packages/admin/src/kit/index';
  import type { EntryDetails, EntrySeoContext } from './lib/types';

  let { seo = $bindable(), errors, disabled, extra }: {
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
  <p class="zv-count">Если оставить поле пустым, используем заголовок и описание сайта</p>
  <Field label="Заголовок для поиска" value={seo.title ?? ''} onvalue={(value) => { setSeo({ title: String(value) }); }} {disabled} error={errors['seo.title']} />
  <Field label="Описание для поиска" type="textarea" value={seo.description ?? ''} onvalue={(value) => { setSeo({ description: String(value) }); }} {disabled} error={errors['seo.description']} />
  {@render extra?.({ seo, errors, disabled, setSeo })}
</section>
