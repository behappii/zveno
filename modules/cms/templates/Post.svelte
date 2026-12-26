<script lang="ts">
  import Blocks from '../../../packages/theme-kit/src/Blocks.svelte';
  import { blockComponents } from 'virtual:zveno-registry';
  import { formatDate, isImageData, textValue, type TemplateProps } from '../../../packages/theme-kit/src/index';
  import Picture from '../../../packages/theme-kit/src/Picture.svelte';
  export let props: TemplateProps;
  $: prefix = props.locale === props.site.defaultLocale ? '' : `/${props.locale}`;
  $: alternate = props.translations?.find((item) => item.locale !== props.locale);
</script>

<article class="post-page" data-template="cms/post-default">
  <div class="post-heading">
  <a class="back-link" href={`${prefix}/blog`}>← {props.locale === 'en' ? 'Journal' : 'Журнал'}</a>
  <div class="post-meta">
    <span class="card-label">{textValue(props.entry?.data.kind) || (props.locale === 'en' ? 'Article' : 'Статья')}</span>
    <time datetime={props.entry?.publishedAt ? new Date(props.entry.publishedAt).toISOString() : undefined}>{formatDate(props.entry?.publishedAt, props.locale)}</time>
  </div>
  <h1>{props.entry?.title}</h1>
  {#if props.entry?.data.excerpt}<p class="lead">{textValue(props.entry.data.excerpt)}</p>{/if}
  {#if alternate}
    <div class="translation-note">
      <span>{props.locale === 'en' ? 'This post is available in another language:' : 'Эта запись есть на другом языке:'}</span>
      <a href={alternate.href} hreflang={alternate.locale}>{alternate.locale === 'en' ? 'Read in English' : 'Читать на русском'}</a>
    </div>
  {/if}
  </div>
  <div class="post-body">
  {#if isImageData(props.entry?.data.cover)}
    <figure class="content-image"><Picture image={props.entry.data.cover} loading="eager" /></figure>
  {/if}
  <Blocks blocks={props.entry?.blocks ?? []} registry={blockComponents} locale={props.locale} assetBase={props.assetBase} versions={props.blockVersions ?? {}} />
  {#if props.navigation?.previous || props.navigation?.next}
    <nav class="post-neighbours" aria-label={props.locale === 'en' ? 'Adjacent posts' : 'Соседние записи'}>
      {#if props.navigation.previous}<a href={props.navigation.previous.href}><span>← {props.locale === 'en' ? 'Previous' : 'Предыдущая'}</span><strong>{props.navigation.previous.title}</strong></a>{/if}
      {#if props.navigation.next}<a href={props.navigation.next.href}><span>{props.locale === 'en' ? 'Next' : 'Следующая'} →</span><strong>{props.navigation.next.title}</strong></a>{/if}
    </nav>
  {/if}
  </div>
</article>
