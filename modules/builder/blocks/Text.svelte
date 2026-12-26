<script lang="ts">
  import type { BuilderBlockProps } from '../../../packages/theme-kit/src/index.ts';

  export let props: BuilderBlockProps['props'];
  export let locale: string;

  $: placeholder = locale.startsWith('ru') ? 'Текст' : 'Text';
  $: text = typeof props.text === 'string' && props.text.trim() ? props.text : placeholder;
</script>

<p class="zv-builder-text">{text}</p>
