<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import RichTextField from '../../../../packages/admin/src/kit/block-fields/RichTextField.svelte';

  let props: ComponentProps<typeof RichTextField> = $props();
</script>

<RichTextField {...props} />
