<script lang="ts">
  import { safeUrl, type BuilderBlockProps } from '../../../packages/theme-kit/src/index.ts';

  export let props: BuilderBlockProps['props'];
  export let locale: string;

  $: placeholder = locale.startsWith('ru') ? 'Кнопка' : 'Button';
  $: label = typeof props.label === 'string' ? props.label.trim() || placeholder : placeholder;
  $: href = typeof props.href === 'string' ? safeUrl(props.href, '') : '';
</script>

{#if href}
  <a class="zv-btn zv-btn--primary" {href}>{label}</a>
{:else}
  <span class="zv-btn zv-btn--secondary">{label}</span>
{/if}
