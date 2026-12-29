<script lang="ts">
  import type { TemplateProps } from '@zveno/theme-kit';
  import Entry from '../../src/Entry.svelte';
  export let props: TemplateProps;
</script>
<Entry {props} post />
