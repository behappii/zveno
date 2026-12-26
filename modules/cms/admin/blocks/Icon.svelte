<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import Icon from '../../../../packages/admin/src/kit/block-fields/Icon.svelte';

  let props: ComponentProps<typeof Icon> = $props();
</script>

<Icon {...props} />
