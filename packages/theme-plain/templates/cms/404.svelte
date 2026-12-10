<script lang="ts">
  import type { TemplateProps } from '../../../theme-kit/src/index';
  export let props: TemplateProps;
  $: home = props.locale === props.site.defaultLocale ? '/' : `/${props.locale}/`;
</script>
<section class="plain-missing">
  <p>404</p>
  <h1 class="t-h2">{props.locale === 'en' ? 'Page not found' : 'Страница не найдена'}</h1>
  <a href={home}>{props.locale === 'en' ? 'Go home' : 'На главную'}</a>
</section>
