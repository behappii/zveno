<script lang="ts">
  import { safeUrl, textValue } from '../../../packages/theme-kit/src/index';
  export let props: Record<string, unknown>;
  export let locale: string;
</script>

{#if props.variant === 'dark'}
  <section class="dark-cta" lang={locale}>
    <div>
      <h2>{textValue(props.title)}</h2>
      <p>{textValue(props.text)}</p>
    </div>
    <div class="hero-actions">
      <a class="button" href={safeUrl(props.href)}>
        {textValue(props.label) || (locale === 'en' ? 'Read more' : 'Подробнее')}
      </a>
      {#if props.secondaryLabel}<a class="button secondary" href={safeUrl(props.secondaryHref)}>{textValue(props.secondaryLabel)}</a>{/if}
    </div>
  </section>
{:else if props.variant === 'panel' || props.variant === 'panel-dark'}
  <aside class="inline-cta" class:panel-dark={props.variant === 'panel-dark'}>
    <div><h3>{textValue(props.title)}</h3>{#if props.text}<p>{textValue(props.text)}</p>{/if}</div>
    <a class="button" href={safeUrl(props.href)}>{textValue(props.label)}</a>
  </aside>
{:else}
  <a class="button" href={safeUrl(props.href)}>
    {textValue(props.label) || (locale === 'en' ? 'Read more' : 'Подробнее')} →
  </a>
{/if}
