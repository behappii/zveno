<script lang="ts">
  type Item = { value: string; label: string };

  let { items, value, label, onchange }: {
    items: Item[];
    value: string;
    label: string;
    onchange: (value: string) => void;
  } = $props();
</script>

<div class="zv-segmented" role="group" aria-label={label}>
  {#each items as item (item.value)}
    <button type="button" aria-pressed={item.value === value} onclick={() => onchange(item.value)}>
      {item.label}
    </button>
  {/each}
</div>
