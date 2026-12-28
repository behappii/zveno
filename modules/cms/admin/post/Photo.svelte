<script lang="ts">
  import { onMount } from 'svelte';
  import { defaultAlt } from '../../../../packages/admin/src/kit/index.ts';
  import { safeUrl } from '../../../../packages/theme-kit/src/index.ts';
  import type { StoredBlock } from '../lib/blocks.ts';
  import type { PhotoPreview } from './photo-loader.ts';

  let { block, locale, disabled, loadPhoto, edit }: {
    block: StoredBlock;
    locale: () => string;
    disabled: () => boolean;
    loadPhoto: (id: number) => Promise<PhotoPreview | undefined>;
    edit: (file?: PhotoPreview) => void;
  } = $props();

  let file = $state.raw<PhotoPreview>();
  let failed = $state(false);
  const fields = $derived(block.props);
  const image = $derived(fields.image as { mediaId: number; alt?: string } | undefined);
  const alt = $derived(image ? image.alt || (file && defaultAlt(file, locale())) || '' : String(fields.alt ?? ''));
  const src = $derived.by(() => {
    if (image) return file?.url;
    // У старых фотографий бывает внешний URL. CSP админки разрешает
    // только свой сайт и настроенное хранилище медиатеки.
    const url = safeUrl(fields.src, '');
    return url && new URL(url, location.href).origin === location.origin ? url : '';
  });
  onMount(() => {
    if (!image) return;
    let active = true;
    loadPhoto(image.mediaId).then(item => {
      if (!active) return;
      file = item;
      failed = !item;
    });
    return () => { active = false; };
  });
</script>

<figure>
  <button type="button" disabled={disabled()} aria-label="Изменить изображение" onclick={() => edit(file)}>
    {#if src && !failed}
      <img {src} {alt} loading="lazy" onerror={() => { failed = true; }} />
    {:else}
      <span>{fields.placeholder || alt || fields.src || (failed ? 'Изображение недоступно' : image ? 'Загрузка изображения…' : 'Выбрать изображение')}</span>
    {/if}
  </button>
  {#if fields.caption}<figcaption>{fields.caption}</figcaption>{/if}
</figure>

<style>
  figure { margin: var(--space-24) 0; }
  button {
    display: block; width: 100%; padding: 0; border: 0; color: var(--ink-3); font: inherit;
    border-radius: var(--radius-control); background: var(--bg-soft); overflow-wrap: anywhere;
  }
  button:enabled { cursor: pointer; }
  button:enabled:hover { outline: 2px solid var(--blue); }
  span { display: block; padding: var(--space-20); }
  img {
    display: block; width: 100%; aspect-ratio: 2.32; border-radius: var(--radius-control);
    object-fit: cover; object-position: center 54%;
  }
  figcaption { margin-top: var(--space-8); color: var(--ink-3); font-size: .875rem; line-height: 1.5; }
  @media (max-width: 700px) { img { aspect-ratio: 1.5; } }
</style>
