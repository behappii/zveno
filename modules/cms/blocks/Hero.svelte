<script lang="ts">
  import { safeUrl, textValue } from '../../../packages/theme-kit/src/index';
  export let props: Record<string, unknown>;
  export let locale: string;
  export let assetBase = '';
  $: secondaryHref = safeUrl(props.secondaryHref, '');
</script>

{#if props.variant === 'home'}
  <section class="home-hero" lang={locale}>
    <div class="home-hero-copy">
      <span class="eyebrow-pill">{textValue(props.eyebrow)}</span>
      <h1>{textValue(props.title)}</h1>
      <p class="lead">{textValue(props.text)}</p>
      <div class="hero-actions">
        {#if props.primaryLabel}<a class="button" href={safeUrl(props.primaryHref, '#features')}>{textValue(props.primaryLabel)}</a>{/if}
        {#if props.secondaryLabel && secondaryHref}<a class="button secondary" href={secondaryHref}>{textValue(props.secondaryLabel)}</a>{/if}
      </div>
    </div>
    <div class="hero-mark-card">
      <img src={`${assetBase}/zveno-mark.svg`} alt="Zveno" width="200" height="200" />
      <div class="hero-mark-labels">
        <span>{locale === 'en' ? 'Core' : 'Ядро'}</span><span>{locale === 'en' ? 'Site' : 'Сайт'}</span><span>{locale === 'en' ? 'Module' : 'Модуль'}</span>
      </div>
    </div>
  </section>
{:else}
  <section class="hero" lang={locale}>
    {#if props.eyebrow}<p class="eyebrow">{textValue(props.eyebrow)}</p>{/if}
    <h2>{textValue(props.title)}</h2>
    {#if props.text}<p>{textValue(props.text)}</p>{/if}
  </section>
{/if}
