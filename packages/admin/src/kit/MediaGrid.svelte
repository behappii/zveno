<script lang="ts">
  import { mediaCaption, thumbnailUrl, type MediaItem } from '../lib/media';

  let { items, selectedId = null, onselect, ondblselect }: {
    items: MediaItem[];
    selectedId?: number | null;
    onselect: (item: MediaItem) => void;
    ondblselect?: (item: MediaItem) => void;
  } = $props();
</script>

<div class="zv-media-grid">
  {#each items as item (item.id)}
    <button
      class="zv-media"
      type="button"
      aria-pressed={item.id === selectedId}
      onclick={() => onselect(item)}
      ondblclick={() => ondblselect?.(item)}
    >
      <span class="zv-media__thumb zv-tint-soft">
        <img class="adm-media-img" src={thumbnailUrl(item)} alt="" loading="lazy" width={item.width} height={item.height} />
      </span>
      <span class="zv-media__cap">
        <b>{item.originalName}</b>
        <span>{mediaCaption(item)}</span>
      </span>
    </button>
  {/each}
</div>
