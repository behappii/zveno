<script lang="ts">
  import type { Snippet } from 'svelte';
  import ViewControls from '../../../packages/admin/src/kit/builder/ViewControls.svelte';
  import type { EditorView } from '../../../packages/admin/src/kit/builder/view.ts';
  import { publicationLabel } from './pages.ts';

  let { backButton, title, titleError, url, locale, state, dirty, revision, publishedRevision, publishing, disabled,
    canPublish, canUndo, canRedo, view, samples, ontitle, onblur, onundo, onredo, onsave, onpublish }: {
    backButton: Snippet;
    title: string;
    titleError?: string;
    url: string;
    locale: string;
    state: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
    dirty: boolean;
    revision: number;
    publishedRevision: number | null;
    publishing: boolean;
    disabled: boolean;
    canPublish: boolean;
    canUndo: boolean;
    canRedo: boolean;
    view: EditorView;
    samples: Snippet;
    ontitle: (title: string) => void;
    onblur: () => void;
    onundo: () => void;
    onredo: () => void;
    onsave: () => void;
    onpublish: () => void;
  } = $props();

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
  {@render backButton()}
  <h1 class="adm-visually-hidden">{title.trim() || 'Страница без заголовка'}</h1>
  <input class="page-title zv-input" type="text" aria-label="Заголовок страницы"
    aria-invalid={Boolean(titleError)} aria-describedby={titleError ? 'builder-title-error' : undefined}
    value={title} maxlength="300" {disabled}
    oninput={(event) => ontitle(event.currentTarget.value)} {onblur} />
  <div class="status">
    <strong>{publishLabel}</strong>
    <span role="status">{publishing ? 'Публикуем…' : status[state]}</span>
  </div>
  <div class="view">
    <ViewControls {view} canUndo={canUndo && !disabled} canRedo={canRedo && !disabled} {onundo} {onredo}>
      {#snippet preview()}
        {@render samples()}
        <div class="identity">
          <span class="zv-chip zv-chip--lang">{locale.toUpperCase()}</span>
          {#if publishedRevision !== null && url}
            <a href={url} class="zv-link" target="_blank" rel="noopener">{url} ↗</a>
          {:else}
            <span>{url}</span>
          {/if}
        </div>
      {/snippet}
    </ViewControls>
  </div>
  <div class="save-actions">
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button"
      disabled={!dirty || disabled || state === 'saving' || state === 'conflict'} onclick={onsave}>Сохранить</button>
    {#if canPublish}
      <button class="zv-btn zv-btn--admin zv-btn--primary" type="button"
        disabled={disabled || state === 'conflict' || (!dirty && revision === publishedRevision)}
        onclick={onpublish}>Опубликовать</button>
    {/if}
  </div>
  {#if titleError}<p class="adm-field-error" role="alert" id="builder-title-error">{titleError}</p>{/if}
</header>

<style>
  .toolbar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: var(--space-8);
    padding: var(--space-8) var(--space-12);
    background: var(--bg);
    border-bottom: 1px solid var(--line);
  }
  .page-title {
    min-width: 0;
    width: 100%;
    margin: 0;
    font-weight: 600;
    border-color: transparent;
  }
  .page-title:hover { border-color: var(--line-control); }
  .status, .identity {
    color: var(--ink-3);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
  .status { display: grid; line-height: 1.3; }
  .status strong { color: var(--ink); }
  .save-actions, .identity {
    display: flex;
    align-items: center;
    gap: var(--space-8);
  }
  .identity {
    padding-top: var(--space-8);
    border-top: 1px solid var(--line);
  }
  .identity a { display: flex; align-items: center; min-height: var(--control-admin); }
  p { grid-column: 1 / -1; margin: 0; }

  @media (max-width: 1099px) {
    .toolbar { grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--space-4); }
    .view { grid-column: 1 / 3; justify-self: start; }
    .save-actions { justify-self: end; }
    .status { text-align: right; }
  }
  @media (max-width: 660px) {
    .toolbar { padding: var(--space-4) var(--space-8); }
    .page-title { grid-column: 2 / -1; }
    .view { grid-row: 3; grid-column: 1 / -1; justify-self: stretch; display: flex; justify-content: center; }
    .status { grid-column: 1 / 3; font-size: 12px; text-align: left; }
    .save-actions { gap: var(--space-4); }
    .save-actions .zv-btn { padding-inline: var(--space-8); font-size: 13px; }
  }
</style>
