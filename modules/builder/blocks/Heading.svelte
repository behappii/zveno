<script lang="ts">
  import type { BuilderBlockProps } from '../../../packages/theme-kit/src/index.ts';

  export let props: BuilderBlockProps['props'];
  export let locale: string;

  $: placeholder = locale.startsWith('ru') ? 'Заголовок' : 'Heading';
  $: text = typeof props.text === 'string' ? props.text.trim() || placeholder : placeholder;
</script>

<h2 class="zv-h2">{text}</h2>
