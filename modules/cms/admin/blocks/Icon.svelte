<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import Icon from '@zveno/admin/block-fields/Icon.svelte';

  let props: ComponentProps<typeof Icon> = $props();
</script>

<Icon {...props} />
