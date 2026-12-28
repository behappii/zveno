<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import ImageField from '@zveno/admin/block-fields/ImageField.svelte';

  let props: ComponentProps<typeof ImageField> = $props();
</script>

<ImageField {...props} />
