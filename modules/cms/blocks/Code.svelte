<script lang="ts">
  import { textValue } from '@zveno/theme-kit';
  export let props: Record<string, unknown>;
  export let locale: string;
</script>

<pre class="code-card" lang={locale}><code>{textValue(props.code)}</code></pre>
