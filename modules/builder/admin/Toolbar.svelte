<script lang="ts">
  import { Segmented, link } from '../../../packages/admin/src/kit/index';
  import { pagesPath, publicationLabel } from './pages.ts';

  export type Width = '390' | '768' | '1280';

  let { title, titleError, url, locale, state, dirty, revision, publishedRevision, publishing, reloading,
    canPublish, canUndo, canRedo, width, onwidth, ontitle, onblur, onundo, onredo, onsave, onpublish }: {
    title: string;
    titleError?: string;
    url: string;
    locale: string;
    state: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
    dirty: boolean;
    revision: number;
    publishedRevision: number | null;
    publishing: boolean;
    reloading: boolean;
    canPublish: boolean;
    canUndo: boolean;
    canRedo: boolean;
    width: Width;
    onwidth: (value: Width) => void;
    ontitle: (title: string) => void;
    onblur: () => void;
    onundo: () => void;
    onredo: () => void;
    onsave: () => void;
    onpublish: () => void;
  } = $props();

  const sizes: Width[] = ['390', '768', '1280'];
  const widths = sizes.map((size) => ({ value: size, label: `${size} px` }));
  const status = {
    saved: 'Изменения сохранены',
    dirty: 'Есть несохранённые изменения',
    saving: 'Сохраняем…',
    error: 'Ошибка сохранения или публикации',
    conflict: 'Конфликт версий',
  };
  const publishLabel = $derived(publishedRevision !== null && dirty
    ? 'Есть изменения' : publicationLabel({ revision, publishedRevision }));
</script>

<header class="toolbar">
  <div class="page-info">
    <a class="zv-link" href={pagesPath} use:link>← Страницы</a>
    <div class="identity">
      <span class="zv-chip zv-chip--lang">{locale.toUpperCase()}</span>
      {#if publishedRevision !== null}
        <a href={url} class="zv-link">{url}</a>
      {:else}
        <span>{url}</span>
      {/if}
    </div>
  </div>
  <div class="page-heading">
    <h1 class="adm-visually-hidden">{title.trim() || 'Страница без заголовка'}</h1>
    <input class="page-title zv-input zv-input--title" type="text" aria-label="Заголовок страницы"
      aria-invalid={Boolean(titleError)} aria-describedby={titleError ? 'builder-title-error' : undefined}
      value={title} maxlength="300" disabled={publishing || reloading}
      oninput={(event) => ontitle(event.currentTarget.value)} {onblur} />
    <span class="zv-tag zv-tag--sm zv-tag--md"
      class:zv-tag--blue={publishLabel === 'Опубликовано'}
      class:zv-tag--gray={publishLabel !== 'Опубликовано'}>{publishLabel}</span>
  </div>
  {#if titleError}<p class="adm-field-error" role="alert" id="builder-title-error">{titleError}</p>{/if}
  <div class="action-bar">
    <div class="view-actions">
      <Segmented label="Ширина предпросмотра" items={widths} value={width}
        onchange={(value) => onwidth(value as Width)} />
      <div class="history" role="group" aria-label="История изменений">
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={!canUndo || publishing || reloading} onclick={onundo}>Отменить</button>
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={!canRedo || publishing || reloading} onclick={onredo}>Повторить</button>
      </div>
    </div>
    <div class="save-actions">
      <span class="save-status" role="status">{publishing ? 'Публикуем…' : status[state]}</span>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button"
        disabled={!dirty || publishing || state === 'saving' || state === 'conflict'} onclick={onsave}>Сохранить</button>
      {#if canPublish}
        <button class="zv-btn zv-btn--admin zv-btn--primary" type="button"
          disabled={publishing || state === 'conflict' || (!dirty && revision === publishedRevision)}
          onclick={onpublish}>Опубликовать</button>
      {/if}
    </div>
  </div>
</header>

<style>
  .toolbar {
    display: grid;
    gap: var(--space-12);
  }

  .page-info, .identity, .page-heading, .action-bar, .view-actions, .history, .save-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-8);
  }

  .action-bar, .page-info { justify-content: space-between; }
  .page-info a { display: inline-flex; align-items: center; min-height: var(--control-admin); }

  .page-title {
    flex: 1 1 250px;
    min-width: 0;
    margin: 0;
  }

  .identity {
    color: var(--ink-3);
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .action-bar {
    padding: var(--space-8);
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: var(--radius-button);
  }

  .save-status {
    color: var(--ink-3);
    font-size: 13px;
  }

  p { margin: 0; }
</style>
