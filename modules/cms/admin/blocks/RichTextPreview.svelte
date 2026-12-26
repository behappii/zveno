<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import RichTextPreview from '../../../../packages/admin/src/kit/block-fields/RichTextPreview.svelte';

  let props: ComponentProps<typeof RichTextPreview> = $props();
</script>

<RichTextPreview {...props} />
