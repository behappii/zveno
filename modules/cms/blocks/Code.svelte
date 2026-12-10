<script lang="ts">
  import { textValue } from '../../../packages/theme-kit/src/index';
  export let props: Record<string, unknown>;
  export let locale: string;
</script>

<pre class="code-card" lang={locale}><code>{textValue(props.code)}</code></pre>
