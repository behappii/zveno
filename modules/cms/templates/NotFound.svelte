<script lang="ts">
  import type { TemplateProps } from '../../../packages/theme-kit/src/index';
  export let props: TemplateProps;
</script>

<section class="not-found" data-template="cms/404-default">
  <p class="error-code">404</p>
  <h1>{props.locale === 'en' ? 'Page not found' : 'Страница не найдена'}</h1>
  {#if props.site.archiveEnabled === false}
    <p>{props.locale === 'en' ? 'The address may have changed, or the page may have been deleted.' : 'Возможно, адрес изменился или страницу удалили.'}</p>
  {:else}
      <p>{props.locale === 'en' ? 'The address may have changed, or the post is not published in this language yet.' : 'Возможно, адрес изменился или запись ещё не опубликована на этом языке.'}</p>
  {/if}
  <div class="hero-actions">
    <a class="button" href={props.locale === props.site.defaultLocale ? '/' : `/${props.locale}/`}>
      {props.locale === 'en' ? 'Back to the home page' : 'Вернуться на главную'}
    </a>
    {#if props.site.archiveEnabled !== false}
      <a class="button secondary" href={props.locale === props.site.defaultLocale ? '/blog' : `/${props.locale}/blog`}>
        {props.locale === 'en' ? 'Open the journal' : 'Открыть журнал'}
      </a>
    {/if}
  </div>
</section>
