<script lang="ts">
  export let type: string;
  export let locale = 'ru';
</script>

<section class="block-fallback" data-block-type={type}>
  {#if locale === 'en'}
    Unsupported block: {type}
  {:else}
    Неподдерживаемый блок: {type}
  {/if}
</section>
