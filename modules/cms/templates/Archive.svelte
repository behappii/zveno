<script lang="ts">
  import { formatDate, safeUrl, textValue, type TemplateProps } from '../../../packages/theme-kit/src/index';
  export let props: TemplateProps;
  $: prefix = props.locale === props.site.defaultLocale ? '' : `/${props.locale}`;
  $: en = props.locale === 'en';
  $: pagination = props.archive?.pagination;
</script>

<section class="archive" data-template="cms/archive-default">
  <h1>{props.locale === 'en' ? 'Journal' : 'Журнал'}</h1>
  <p class="archive-intro">{props.locale === 'en'
    ? 'Development news, design decisions explained, and guides for theme and module authors.'
    : 'Новости разработки, разборы решений и инструкции для авторов тем и модулей.'}</p>
  <div class="post-list">
    {#each props.archive?.items ?? props.entries ?? [] as entry}
      <a class="post-card" href={safeUrl(`${prefix}/blog/${encodeURIComponent(entry.slug)}`)}>
        <div class="post-meta">
          <span class="card-label">{textValue(entry.data.kind) || (props.locale === 'en' ? 'Article' : 'Статья')}</span>
          <time datetime={entry.publishedAt ? new Date(entry.publishedAt).toISOString() : undefined}>{formatDate(entry.publishedAt, props.locale)}</time>
          <span class="entry-locales">{Array.isArray(entry.data.availableLocales) ? entry.data.availableLocales.join(' ') : entry.locale.toUpperCase()}</span>
        </div>
        <h2>{entry.title}</h2>
        <p>{textValue(entry.data.excerpt)}</p>
        <span class="read-more">{props.locale === 'en' ? 'Read' : 'Читать'} →</span>
      </a>
    {:else}
      <section class="empty-archive">
        <h2>{props.locale === 'en' ? 'No posts in the journal yet' : 'В журнале пока нет записей'}</h2>
        <p>{props.locale === 'en' ? 'The first posts will appear here. Posts in this language may come later.' : 'Первые публикации появятся здесь. На этом языке записи могут выйти позже.'}</p>
        <a class="button secondary" href={`${prefix}/`}>{props.locale === 'en' ? 'Back home' : 'Вернуться на главную'}</a>
      </section>
    {/each}
  </div>
  {#if pagination && pagination.pages > 1}
    {@const previous = safeUrl(pagination.previous, '')}
    {@const next = safeUrl(pagination.next, '')}
    <nav class="archive-pages" aria-label={en ? 'Archive pages' : 'Страницы архива'}>
      {#if previous}<a rel="prev" href={previous}>{en ? 'Previous' : 'Назад'}</a>{/if}
      <span aria-current="page">{en ? `Page ${pagination.page} of ${pagination.pages}` : `Страница ${pagination.page} из ${pagination.pages}`}</span>
      {#if next}<a rel="next" href={next}>{en ? 'Next' : 'Далее'}</a>{/if}
    </nav>
  {/if}
</section>
