<script lang="ts">
  import { api, MediaPicker, thumbnailUrl, type MediaItem } from '../../../packages/admin/src/kit/index';

  let { value, disabled, error, onchange }: {
    value: string | boolean;
    disabled: boolean;
    error?: string;
    onchange: (id: string) => void;
  } = $props();

  let picking = $state(false);
  let media = $state.raw<MediaItem>();
  let failed = $state(false);
  const id = $derived(Number(value));

  $effect(() => {
    failed = false;
    if (!id || id === media?.id) return;
    let active = true;
    api.get<MediaItem>(`/api/media/${id}`).then(item => {
      if (active) media = item;
    }).catch(() => { if (active) failed = true; });
    return () => { active = false; };
  });

  function select(item: MediaItem) {
    media = item;
    onchange(String(item.id));
  }
</script>

<section class="zv-panel" aria-label="Обложка">
  <div class="zv-panel__head">
    <h2>Обложка</h2>
    {#if id && !disabled}
      <button class="zv-navlink" onclick={() => { picking = true; }}>Заменить</button>
    {/if}
  </div>
  {#if id}
    <div class="cover">
      {#if media && media.id === id}
        <img src={thumbnailUrl(media)} alt={media.originalName} />
      {:else}
        <p class="zv-count">{failed ? 'Не удалось загрузить обложку.' : 'Загружаем…'}</p>
      {/if}
      {#if !disabled}
        <button class="zv-icon-btn" aria-label="Убрать обложку" title="Убрать обложку" onclick={() => onchange('')}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18"/>
          </svg>
        </button>
      {/if}
    </div>
  {:else if !disabled}
    <button class="zv-pick" onclick={() => { picking = true; }}>Выбрать обложку</button>
  {:else}
    <span class="zv-count">Без обложки</span>
  {/if}
  {#if error}<span class="adm-field-error">{error}</span>{/if}
  {#if !disabled}<MediaPicker bind:open={picking} onselect={select}/>{/if}
</section>

<style>
  .cover { position: relative; min-height: var(--control-admin); }
  .cover img { display: block; width: 100%; aspect-ratio: 2.12; object-fit: cover; border-radius: var(--radius-control); }
  .cover button { position: absolute; top: var(--space-4); right: var(--space-4); }
  .cover svg { padding: var(--space-4); background: var(--bg); border-radius: var(--radius-chip); }
  .zv-navlink { background: transparent; padding: 0; border: 0; cursor: pointer; min-height: var(--control-admin); margin-block: calc(-1 * var(--space-8)); }
</style>
