<script lang="ts">
  import { safeUrl } from '@zveno/theme-kit';

  let { data }: { data: { title: string; photos: string[] } } = $props();
</script>

<section class="content-image">
  <h2 class="zv-h3">{data.title}</h2>
  {#each data.photos as photo}
    {@const src = safeUrl(photo, '')}
    {#if src}<img {src} alt={data.title} />{/if}
  {/each}
</section>
