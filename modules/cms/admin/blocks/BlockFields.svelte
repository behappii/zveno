<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import BlockFields from '@zveno/admin/block-fields/BlockFields.svelte';

  let props: ComponentProps<typeof BlockFields> = $props();
</script>

<BlockFields {...props} />
