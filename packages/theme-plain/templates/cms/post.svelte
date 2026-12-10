<script lang="ts">
  import type { TemplateProps } from '../../../theme-kit/src/index';
  import Entry from '../../src/Entry.svelte';
  export let props: TemplateProps;
</script>
<Entry {props} post />
