<script lang="ts" module>
  let counter = 0;
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { ApiFailure, Field, MediaPicker, api, defaultAlt, thumbnailUrl, type MediaItem } from '../../../../packages/admin/src/kit/index';

  type ImageValue = { mediaId: number; alt?: string };

  let { label, value, locale = '', disabled = false, error = null, onchange }: {
    label: string;
    value: unknown;
    locale?: string;
    disabled?: boolean;
    error?: string | null;
    onchange: (next: ImageValue | undefined) => void;
  } = $props();

  const current = $derived.by((): ImageValue | null => {
    const raw = value as { mediaId?: unknown; alt?: unknown } | null | undefined;
    if (!raw || typeof raw.mediaId !== 'number') return null;
    return { mediaId: raw.mediaId, alt: typeof raw.alt === 'string' ? raw.alt : undefined };
  });

  const uid = `adm-image-${++counter}`;
  let picking = $state(false);
  let loadError = $state<string | null>(null);
  let attempt = $state(0);
  let replaceButton = $state<HTMLButtonElement | undefined>();
  let item = $state<MediaItem | null>(null);
  let missing = $state(false);

  $effect(() => {
    const id = current?.mediaId;
    void attempt;
    if (id === undefined) { item = null; missing = false; loadError = null; return; }
    if (item?.id === id) return;
    let stale = false;
    missing = false;
    loadError = null;
    api.get<MediaItem>(`/api/media/${id}`).then((loaded) => {
      if (!stale) item = loaded;
    }).catch((failure) => {
      if (stale) return;
      item = null;
      if (failure instanceof ApiFailure && failure.status === 404) missing = true;
      else loadError = failure instanceof ApiFailure ? failure.message : 'Не удалось загрузить сведения о файле.';
    });
    return () => { stale = true; };
  });

  function choose(next: MediaItem) {
    item = next;
    missing = false;
    // Описание блока не переносится на другую картинку.
    onchange({ mediaId: next.id });
    // Окно закрылось, фокус вернётся к странице: ставим его на «Заменить».
    tick().then(() => replaceButton?.focus());
  }

  function setAlt(text: string) {
    if (!current) return;
    onchange(text ? { mediaId: current.mediaId, alt: text } : { mediaId: current.mediaId });
  }

  const fileAlt = $derived(item ? defaultAlt(item, locale) : '');
</script>

<div class="adm-image-field" role="group" aria-labelledby={`${uid}-label`} aria-describedby={error ? `${uid}-error` : undefined}>
  <div class="zv-field">
    <span id={`${uid}-label`}>{label}</span>
    {#if current}
      <div class="adm-image-field__chosen">
        <span class="zv-media__thumb zv-tint-soft adm-image-field__thumb">
          {#if item}<img class="adm-media-img" src={thumbnailUrl(item)} alt="" />{/if}
        </span>
        <span class="adm-image-field__name">
          {#if item}<b>{item.originalName}</b>{:else if missing}<b>Файл удалён из медиатеки</b>{:else if loadError}<b>{loadError}</b>{:else}<b>Загрузка…</b>{/if}
        </span>
        {#if !disabled}
          {#if loadError}
            <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { attempt += 1; }}>Повторить</button>
          {/if}
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" bind:this={replaceButton} onclick={() => { picking = true; }}>Заменить</button>
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => onchange(undefined)}>Убрать</button>
        {/if}
      </div>
    {:else if !disabled}
      <button class="zv-pick" type="button" onclick={() => { picking = true; }}>Выбрать из медиатеки</button>
    {:else}
      <span class="adm-static">Картинка не выбрана</span>
    {/if}
  </div>
  {#if current}
    <Field
      label="Описание для незрячих (alt) в этом блоке"
      value={current.alt ?? ''}
      {disabled}
      onvalue={(next) => setAlt(String(next))}
    />
    <span class="zv-count">{fileAlt ? `По умолчанию: «${fileAlt}»` : 'По умолчанию описание не задано.'}</span>
  {/if}
  {#if error}<span class="adm-field-error" id={`${uid}-error`} role="alert">{error}</span>{/if}
</div>

{#if !disabled}<MediaPicker bind:open={picking} onselect={choose} />{/if}
