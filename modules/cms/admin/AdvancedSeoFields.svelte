<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { ApiFailure, Field, MediaPicker, api, thumbnailUrl, type MediaItem } from '../../../packages/admin/src/kit/index';
  import type { EntrySeoContext } from './lib/types';

  let { seo, errors, disabled, setSeo }: EntrySeoContext = $props();
  const uid = $props.id();
  let picking = $state(false);
  let button = $state<HTMLButtonElement>();
  let item = $state<MediaItem | null>(null);
  let loadError = $state<string | null>(null);
  let attempt = $state(0);
  const image = $derived(item?.id === seo.imageMediaId ? item : null);

  $effect(() => {
    const id = seo.imageMediaId;
    void attempt;
    if (id === undefined) { item = null; loadError = null; return; }
    if (untrack(() => item?.id === id)) return;
    let stale = false;
    loadError = null;
    api.get<MediaItem>(`/api/media/${id}`).then((loaded) => {
      if (!stale) item = loaded;
    }).catch((error) => {
      if (stale) return;
      item = null;
      loadError = error instanceof ApiFailure && error.status === 404
        ? 'Файл удалён из медиатеки' : 'Не удалось загрузить сведения о файле.';
    });
    return () => { stale = true; };
  });

  function choose(next: MediaItem) {
    item = next;
    loadError = null;
    setSeo({ imageMediaId: next.id });
    void tick().then(() => button?.focus());
  }

  function remove() {
    setSeo({ imageMediaId: undefined });
    void tick().then(() => button?.focus());
  }
</script>

<div class="zv-field" role="group" aria-labelledby={`${uid}-label`} aria-describedby={errors['seo.imageMediaId'] ? `${uid}-error` : undefined}>
  <span id={`${uid}-label`}>Картинка для соцсетей</span>
  {#if seo.imageMediaId}
    <div class="adm-image-field__chosen">
      <span class="zv-media__thumb zv-tint-soft adm-image-field__thumb">
        {#if image}<img class="adm-media-img" src={thumbnailUrl(image)} alt="" />{/if}
      </span>
      <span class="adm-image-field__name"><b>{image?.originalName ?? loadError ?? 'Загрузка…'}</b></span>
    </div>
    {#if loadError && !disabled}
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { attempt += 1; }}>Повторить</button>
    {/if}
  {/if}
  <div class="adm-actions">
    <button class={seo.imageMediaId ? 'zv-btn zv-btn--admin zv-btn--secondary' : 'zv-pick'} type="button"
      bind:this={button} {disabled} onclick={() => { picking = true; }}>{seo.imageMediaId ? 'Заменить' : 'Выбрать из медиатеки'}</button>
    {#if seo.imageMediaId}
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" {disabled} onclick={remove}>Убрать</button>
    {/if}
  </div>
  {#if errors['seo.imageMediaId']}<span id={`${uid}-error`} class="adm-field-error" role="alert">{errors['seo.imageMediaId']}</span>{/if}
</div>
<Field label="Не индексировать" type="boolean" value={seo.noindex} onvalue={(value) => { setSeo({ noindex: Boolean(value) }); }} {disabled} />
{#if errors['seo.noindex']}<span class="adm-field-error" role="alert">{errors['seo.noindex']}</span>{/if}
{#if !disabled}<MediaPicker bind:open={picking} onselect={choose} />{/if}
