<script lang="ts">
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import {
    ApiFailure, EmptyState, Field, api, can, link, location, navigate, navigateUnguarded, plural, session, setNavigationGuard,
  } from '@zveno/admin';
  import { roleAtLeast } from '@zveno/module-kit';
  import SeoFields from './SeoFields.svelte';
  import CoverField from './CoverField.svelte';
  import { toCanvas } from '../src/builder-adapter';
  import logo from '@zveno/design/zveno-logo.svg';
  import mark from '@zveno/design/zveno-mark.svg';
  import './entry.css';
  import { clearBlockErrors, type StoredBlock } from './lib/blocks';
  import { inputType, toData, toFormValues, type FormValue } from './lib/fields';
  import { adminEntryPath, publicPath, publicPathPrefix } from '../src/paths';
  import { contentSection } from './lib/sections';
  import { statusLabel, statusTone } from './lib/labels';
  import { slugify } from './lib/translit';
  import type { EntryDetails, EntrySeoContext, EntrySidebarContext, EntryTermsContext, TypesResponse } from './lib/types';

  let { params, sidebar, termPicker, advancedSeo }: {
    params: Record<string, string>;
    sidebar?: Snippet<[EntrySidebarContext]>;
    termPicker?: Snippet<[EntryTermsContext]>;
    advancedSeo?: Snippet<[EntrySeoContext]>;
  } = $props();
  // Страница пересоздаётся при смене адреса (App.svelte, {#key path}), поэтому id читается один раз.
  const entryId = untrack(() => params.id);
  const isNew = entryId === undefined;
  const pathname = untrack(() => $location.pathname);
  const { type: sectionType, base: listPath } = contentSection(pathname);

  let types = $state<TypesResponse | null>(null);
  const section = $derived(contentSection(pathname, types?.types));
  let blocks = $state.raw<StoredBlock[]>([]);
  let entry = $state.raw<EntryDetails | null>(null);
  let missing = $state(false);

  let seo = $state<EntryDetails['seo']>({ noindex: false });
  let title = $state('');
  let slug = $state('');
  let slugTouched = $state(!isNew);
  let type = $state(sectionType);
  let locale = $state('');
  let termIds = $state<number[]>([]);
  let values = $state<Record<string, FormValue>>({});

  let errors = $state<Record<string, string>>({});
  let failure = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  const post = sectionType === 'post';
  const narrow = matchMedia('(max-width: 899px)');
  let compact = $state(narrow.matches);
  let panelOpen = $state(post && !narrow.matches);
  let panelTab = $state<'entry' | 'seo'>('entry');
  let panelToggle: HTMLButtonElement;
  let panelClose = $state<HTMLButtonElement>();
  let focusMode = $state(false);
  let canvas = $state(!post);
  let inlineDirty = $state(false);
  let generation = $state(0);
  let words = $state(0);
  let previewDialog = $state<HTMLDialogElement>();
  let slugField: HTMLInputElement;
  let previewHtml = $state('');
  let active = true;
  let autoSaving = $state(false);
  const drawer = $derived((compact || canvas) && panelOpen && !focusMode);
  const backPath = $derived(locale === types?.defaultLocale ? listPath : listPath + '?locale=' + encodeURIComponent(locale));
  const pathPrefix = $derived(types ? publicPathPrefix(type, locale, types.defaultLocale, types.types) : '');

  let confirmingDelete = $state(false);

  const user = $derived($session?.user ?? null);
  const definition = $derived(types?.types.find((item) => item.name === type) ?? null);
  const currentData = $derived(toData(definition?.fields ?? [], values));
  const isEditor = $derived(user ? roleAtLeast(user.role, 'editor') : false);
  const ownDraft = $derived(Boolean(entry && user && entry.authorId === user.id && entry.status === 'draft'));
  const canEdit = $derived(can(user, 'entries.edit') && (isNew || isEditor || ownDraft));
  const canPublish = $derived(!isNew && can(user, 'entries.publish'));
  const canDelete = $derived(!isNew && can(user, 'entries.delete') && (isEditor || ownDraft));
  const publishFirst = $derived(canPublish && (entry?.status === 'draft' || entry?.hasUnpublishedChanges === true));

  // Снимок сохранённого состояния формы: по нему узнаём о несохранённых правках.
  let snapshot = $state<string | null>(null);
  const current = () => JSON.stringify({ title, slug, locale, type, termIds, seo, data: values, blocks });
  const dirty = $derived(inlineDirty || (snapshot !== null && current() !== snapshot));

  const saveStatus = $derived(busy ? 'Выполняем…' : dirty ? 'Есть изменения' : notice ?? (entry ? 'Сохранено' : section.newLabel));

  const leaveMessage = 'Есть несохранённые изменения. Уйти без сохранения?';
  const warnOnUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };

  $effect(() => {
    if (!dirty) return;
    setNavigationGuard(() => window.confirm(leaveMessage));
    window.addEventListener('beforeunload', warnOnUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', warnOnUnload);
    };
  });
  onDestroy(() => { active = false; setNavigationGuard(null); });
  onMount(() => {
    const resize = () => {
      compact = narrow.matches;
      panelOpen = !compact && !canvas;
    };
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  });

  async function togglePanel(show: boolean) {
    panelOpen = show;
    await tick();
    if (drawer) panelClose?.focus();
    if (!show) panelToggle?.focus();
  }

  function keyboard(event: KeyboardEvent) {
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      if (drawer) void togglePanel(false);
      else if (focusMode) focusMode = false;
    }
    if ((event.metaKey || event.ctrlKey) && event.code === 'KeyS') {
      event.preventDefault();
      if (canEdit && !inlineDirty && dirty && !busy) void save();
    }
  }

  function switchEditor(next: boolean) {
    if (busy || inlineDirty) return;
    canvas = next;
    focusMode = false;
    panelOpen = !canvas && !compact;
    inlineDirty = false;
  }

  function changeBlocks(next: StoredBlock[]) {
    blocks = next;
    errors = clearBlockErrors(errors);
    notice = null;
  }

  const fieldsOf = (name: string) => types?.types.find((item) => item.name === name)?.fields ?? [];

  function fill(next: EntryDetails) {
    entry = next;
    seo = { ...next.seo };
    title = next.title;
    slug = next.slug;
    type = next.type;
    locale = next.locale;
    termIds = next.termIds ?? [];
    values = toFormValues(fieldsOf(next.type), next.data);
    blocks = next.blocks;
    inlineDirty = false;
    snapshot = current();
  }

  onMount(async () => {
    try {
      types = await api.get<TypesResponse>('/api/cms/types');
      if (post && types.postEditor === 'canvas') switchEditor(true);
      if (isNew) {
        const wanted = new URLSearchParams(window.location.search).get('locale');
        locale = wanted && types.locales.includes(wanted) ? wanted : types.defaultLocale;
        values = toFormValues(fieldsOf(type), {});
        snapshot = current();
      } else {
        const loaded = await api.get<EntryDetails>(`/api/cms/entries/${encodeURIComponent(entryId ?? '')}`);
        if (!active) return;
        const canonical = adminEntryPath(loaded.type, loaded.id);
        if (canonical !== window.location.pathname.replace(/\/+$/, '')) {
          navigate(canonical + window.location.search, { replace: true });
          return;
        }
        fill(loaded);
      }
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 404 || error.status === 400)) missing = true;
      else failure = error instanceof ApiFailure ? error.message : section.loadError;
    }
  });

  function onTitle(event: Event) {
    title = (event.currentTarget as HTMLInputElement).value;
    if (!slugTouched) slug = slugify(title);
  }

  async function run(action: () => Promise<void>) {
    if (!active || busy) return;
    busy = true;
    errors = {};
    failure = null;
    notice = null;
    try {
      await action();
    } catch (error) {
      if (error instanceof ApiFailure) {
        errors = error.fields ?? {};
        failure = error.message;
        const names = Object.keys(errors);
        if (names.some(k => /^(seo|termIds|locale|data)(\.|$)/.test(k))) {
          focusMode = false;
          panelTab = names.some(k => k.startsWith('seo')) ? 'seo' : 'entry';
          void togglePanel(true);
        }
      } else {
        failure = 'Не удалось выполнить действие. Повторите попытку.';
      }
    } finally {
      busy = false;
    }
  }

  // Возвращает данные формы или null, если их нельзя отправлять.
  function collect(): Record<string, unknown> | null {
    const collected = currentData;
    if (!title.trim() || !slug) {
      failure = 'Укажите заголовок и адрес.';
      errors = { ...(!title.trim() ? { title: 'Введите заголовок.' } : {}), ...(!slug ? { slug: 'Введите адрес.' } : {}) };
      focusMode = false;
      return null;
    }
    if (Object.keys(collected.errors).length > 0) {
      errors = collected.errors;
      failure = 'Проверьте заполнение полей.';
      return null;
    }
    return collected.data;
  }

  function editorialFields() {
    return {
      seo: advancedSeo ? seo : { title: seo.title, description: seo.description },
      ...(termPicker && types?.taxonomies.length ? { termIds } : {}),
    };
  }

  // Запоминаем именно отправленную версию. Ввод во время автосохранения
  // останется несохранённым и попадёт в следующий запрос с новым токеном.
  async function persist(publishing: boolean) {
    if (!canEdit || inlineDirty) return;
    const data = collect();
    if (!data) return;
    const sent = current();
    const payload = { title, slug, data, ...editorialFields(), blocks };
    if (!entry) {
      const created = await api.post<EntryDetails>('/api/cms/entries', { type, locale, ...payload });
      if (active) navigateUnguarded(adminEntryPath(created.type, created.id), { replace: true });
      return;
    }
    if (dirty) {
      const saved = await api.patch<EntryDetails>(`/api/cms/entries/${entry.id}`, { ...payload, expectedUpdatedAt: entry.updatedAt });
      if (!active) return;
      entry = saved;
      snapshot = sent;
      if (current() !== sent) return;
      notice = 'Сохранено';
    }
    if (publishing && canPublish) {
      fill(await api.post<EntryDetails>(`/api/cms/entries/${entry.id}/publish`, { expectedUpdatedAt: entry.updatedAt }));
      notice = 'Опубликовано';
    }
  }

  function save() { return run(() => persist(false)); }
  function publish() { return run(() => persist(true)); }

  $effect(() => {
    if (!post || canvas || !entry || !canEdit || busy || !dirty || failure || !title.trim() || !slug) return;
    const sent = current();
    const timer = setTimeout(async () => {
      if (!active || busy || current() !== sent) return;
      autoSaving = true;
      try { await save(); } finally { autoSaving = false; }
    }, 4000);
    return () => clearTimeout(timer);
  });

  const showPreview = () => run(async () => {
    const url = entry ? `/api/cms/entries/${entry.id}/preview` : `/api/cms/preview/${type}`;
    const result = await api.post<{ html: string }>(url, {
      mode: 'reader', title, ...(slug ? { slug } : {}), data: currentData.data, document: toCanvas(blocks), ...(!entry ? { locale } : {}),
    });
    if (!active) return;
    previewHtml = result.html;
    previewDialog?.showModal();
  });

  async function updateEntry(action: () => Promise<EntryDetails>, message: string) {
    if (!entry || !canEdit || busy) return;
    await run(async () => {
      fill(await action());
      generation++;
      notice = message;
      if (drawer) void togglePanel(false);
    });
  }

  function unpublish() {
    const object = sectionType === 'page' || post ? 'запись' : 'материал';
    if (!entry || busy || (dirty && !window.confirm(`Есть несохранённые изменения. Снять ${object} с публикации без сохранения?`))) return;
    const { id, updatedAt } = entry;
    return run(async () => {
      fill(await api.post<EntryDetails>(`/api/cms/entries/${id}/unpublish`, { expectedUpdatedAt: updatedAt }));
      generation++;
      notice = 'Снято с публикации';
    });
  }

  const locked = $derived(busy && !autoSaving);
  const blocked = $derived(!canEdit || locked);
  const remove = () => run(async () => {
    if (!entry) return;
    const back = `${listPath}?locale=${entry.locale}`;
    try {
      await api.delete(`/api/cms/entries/${entry.id}`);
    } catch (error) {
      confirmingDelete = false;
      throw error;
    }
    if (active) navigateUnguarded(back);
  });

</script>

<svelte:window onkeydown={keyboard} />

{#snippet address()}
  <div class="entry-url t-small">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5m2 6a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19"/></svg>
    <label>{pathPrefix}<input bind:this={slugField} aria-label="Адрес" bind:value={slug} oninput={() => { slugTouched = true; }}
      placeholder="адрес" disabled={blocked} aria-invalid={!!errors.slug} maxlength="200" /></label>
    {#if canEdit}
      <button class="zv-icon-btn" title="Изменить адрес" aria-label="Изменить адрес" onclick={() => { slugField.focus(); slugField.select(); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l5-1L21 7l-4-4L4 16ZM14 6l4 4"/></svg>
      </button>
    {/if}
  </div>
{/snippet}

{#snippet heading()}
  <div class="entry-heading">
    {#if canvas}
      <input class="entry-title" aria-label={section.titleInput} placeholder={section.titleInput} value={title}
        disabled={blocked} aria-invalid={!!errors.title} maxlength="300" oninput={onTitle} />
    {:else}
      <textarea class="entry-title" rows="1" aria-label={section.titleInput} placeholder={section.titleInput} value={title}
        disabled={blocked} aria-invalid={!!errors.title} maxlength="300" oninput={onTitle}
        onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector<HTMLElement>('[aria-label="Текст записи"]')?.focus(); } }}></textarea>
    {/if}
    {#if !focusMode}{@render address()}{/if}
  </div>
{/snippet}

{#snippet previewButton()}
  {#if canEdit}
    <button class="entry-preview" type="button" aria-label={canvas ? 'Открыть предпросмотр' : 'Предпросмотр'}
      title="Предпросмотр" disabled={busy || inlineDirty} onclick={showPreview}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0"/></svg>
      <span>{canvas ? 'Открыть предпросмотр' : 'Предпросмотр'}</span>
    </button>
  {/if}
{/snippet}

{#snippet toolbar(controls?: Snippet)}
  <header class="entry-bar" class:with-canvas={canvas} hidden={focusMode}>
    <picture><source media="(max-width: 760px)" srcset={mark}><img src={logo} alt="Zveno" /></picture>
    <a class="entry-back" href={backPath} use:link aria-label={section.title} title={section.title}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7" /></svg>
      <span>{section.title}</span>
    </a>
    {#if canvas}
      {@render heading()}
    {:else}
      <span class={`entry-badge zv-tag zv-tag--sm zv-tag--md zv-tag--${statusTone(entry?.status ?? 'draft')}`}>
        {statusLabel(entry?.status ?? 'draft')}
      </span>
    {/if}
    {#if controls}<div class="entry-controls">{@render controls()}</div>{/if}
    <div class="entry-actions">
      <span class="entry-state t-admin-caption" role="status">{saveStatus}</span>
      {#if !canvas}{@render previewButton()}{/if}
      {#if canvas && post && types?.postEditor !== 'canvas'}
        <button class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy || inlineDirty} onclick={() => switchEditor(false)}>К тексту</button>
      {/if}
      {#if canEdit}
        <button class="zv-btn zv-btn--admin" class:zv-btn--secondary={canPublish} class:zv-btn--primary={!canPublish}
          disabled={busy || (!dirty && !isNew)} onclick={save}>Сохранить</button>
      {/if}
      {#if canPublish}
        <button class="zv-btn zv-btn--admin zv-btn--primary" disabled={busy || (!publishFirst && !dirty)}
          onclick={publish}>Опубликовать</button>
      {/if}
      <button bind:this={panelToggle} class="zv-icon-btn entry-settings" aria-label={section.settings}
        title={section.settings} aria-expanded={panelOpen} aria-controls="entry-panel"
        onclick={() => togglePanel(!panelOpen)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if canvas}<path d="M4 6h6m4 0h6M4 18h10m4 0h2M4 12h1m4 0h11"/><circle cx="12" cy="6" r="2"/><circle cx="7" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>
          {:else}<path d="M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M15 4v16"/>{/if}
        </svg>
      </button>
    </div>
  </header>
  {#if failure}
    <div class="entry-notice adm-error" role="alert">
      {failure} {Array.from(new Set(Object.values(errors))).join(' ')}
    </div>
  {:else if !canEdit}
    <p class="entry-notice">Автор может менять только свои черновики.</p>
  {/if}
{/snippet}

{#if missing}
  <EmptyState title={section.missing} text={sectionType === 'page' || post
    ? 'Возможно, её удалили или адрес введён с ошибкой.' : 'Возможно, его удалили или адрес введён с ошибкой.'}>
    <a class="zv-btn zv-btn--secondary" href={listPath} use:link>{section.all}</a>
  </EmptyState>
{:else if !types || (!isNew && !entry)}
  <a class="zv-navlink" href={listPath} use:link>{section.back}</a>
  {#if failure}<p class="adm-error" role="alert">{failure}</p>{:else}<p class="adm-loading" role="status">Загрузка</p>{/if}
{:else}
  <div class="cms-entry" class:entry-focus={focusMode} class:entry-canvas={canvas}>
    {#if canvas}
      <div class="canvas-host" inert={drawer}>
        {#key generation}
          {#await import('./blocks/VisualBlocks.svelte')}
            <p class="adm-loading" role="status">Загружаем холст…</p>
          {:then visual}
            <visual.default {entry} {type} {title} {slug} data={currentData.data} {locale} {blocks} {errors} disabled={blocked}
              showPreview={canEdit} onchange={changeBlocks} oninlinedirty={(value) => { inlineDirty = value; }} {toolbar} preview={previewButton}/>
          {:catch}
            {@render toolbar()}
            <p class="adm-error" role="alert">Не удалось загрузить холст. Обновите страницу.</p>
          {/await}
        {/key}
      </div>
    {:else}
      <div class="entry-top" inert={drawer}>{@render toolbar()}</div>
      <div class="entry-scroll" inert={drawer}>
        <article class="zv-block">
          {@render heading()}
          {#key generation}
            {#await import('./PostBody.svelte')}
              <p class="adm-loading" role="status">Загружаем редактор…</p>
            {:then body}
              <body.default {blocks} {locale} disabled={blocked} focus={focusMode}
                onfocusmode={() => { focusMode = !focusMode; }}
                onchange={changeBlocks} onwords={(n) => { words = n; }}/>
            {:catch}
              <p class="adm-error" role="alert">Не удалось загрузить редактор. Обновите страницу.</p>
            {/await}
          {/key}
        </article>
      </div>
      <footer class="entry-footer t-admin-caption" hidden={focusMode}>
        <span>{plural(words, ['слово', 'слова', 'слов'])} · {Math.max(1, Math.ceil(words / 180))} мин чтения</span>
        <span role="status">{saveStatus}</span>
      </footer>
    {/if}
    {#if drawer}
      <button class="entry-shade" aria-label="Скрыть панель" tabindex="-1" onclick={() => togglePanel(false)}></button>
    {/if}
    <aside id="entry-panel" hidden={!panelOpen || focusMode} class:entry-drawer={drawer} aria-label="Параметры материала">
      <nav class="zv-tabs" aria-label="Параметры">
        <button aria-pressed={panelTab === 'entry'} onclick={() => { panelTab = 'entry'; }}>{section.editorTab}</button>
        <button aria-pressed={panelTab === 'seo'} onclick={() => { panelTab = 'seo'; }}>SEO</button>
        {#if drawer}
          <button bind:this={panelClose} class="zv-icon-btn" aria-label="Закрыть настройки" onclick={() => togglePanel(false)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        {/if}
      </nav>
      <div hidden={panelTab !== 'entry'}>
        <section class="zv-panel">
          <div class="zv-panel__head">
            <h2>Публикация</h2>
            <span class={`zv-tag zv-tag--sm zv-tag--md zv-tag--${statusTone(entry?.status ?? 'draft')}`}>{statusLabel(entry?.status ?? 'draft')}</span>
          </div>
          <dl class="zv-kv">
            <dt>Автор</dt><dd>{entry && entry.authorId !== user?.id ? (entry.authorId ? '№ ' + entry.authorId : '—') : user?.email}</dd>
            {#if !isNew || types.locales.length === 1}<dt>Язык</dt><dd>{locale.toUpperCase()}</dd>{/if}
            {#if entry}<dt>Изменено</dt><dd>{new Date(entry.updatedAt).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}</dd>{/if}
          </dl>
          {#if isNew && types.locales.length > 1}
            <Field label="Язык" type="select" bind:value={locale} onedit={() => { termIds = []; }}
              disabled={blocked} error={errors.locale ?? null}
              options={types.locales.map((code) => ({ value: code, label: code.toUpperCase() }))}/>
          {/if}
          {#if entry?.status === 'published'}
            {#if entry.hasUnpublishedChanges}<p class="adm-notice">Есть неопубликованные изменения</p>{/if}
            <a class="zv-link" href={entry.publicPath} target="_blank" rel="noopener">Открыть на сайте</a>
            {#if canPublish}<button class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy} onclick={unpublish}>Снять с публикации</button>{/if}
          {/if}
        </section>
        {#if post && definition?.fields.some(field => field.name === 'imageMediaId')}
          <CoverField value={values.imageMediaId} disabled={blocked} error={errors['data.imageMediaId']}
            onchange={(value) => { values.imageMediaId = value; }} />
        {/if}
        {@render termPicker?.({
          taxonomies: types.taxonomies, type, locale, termIds, disabled: blocked, error: errors.termIds,
          setTermIds: (ids) => { termIds = ids; },
        })}
        {#each definition?.fields ?? [] as field (field.name)}
          {#if !post || field.name !== 'imageMediaId'}
            <div class="zv-panel">
              <Field label={field.label} type={inputType(field.type)} bind:value={values[field.name]}
                error={errors[`data.${field.name}`] ?? null} disabled={blocked}/>
            </div>
          {/if}
        {/each}
        {#if post && !canvas && canEdit}
          <div class="zv-panel">
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy}
              onclick={() => switchEditor(true)}>Открыть блоки на холсте</button>
          </div>
        {/if}
        {#if entry}{@render sidebar?.({ entry, user, canEdit, busy, dirty, locales: types.locales, listPath, draftSlug: slug, run, updateEntry })}{/if}
        {#if canDelete}
          <div class="zv-panel">
            {#if confirmingDelete}
              <button class="zv-btn zv-btn--admin zv-btn--danger" disabled={busy} onclick={remove}>Удалить безвозвратно</button>
              <button class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => { confirmingDelete = false; }}>Отмена</button>
            {:else}
              <button class="zv-btn zv-btn--admin zv-btn--danger" disabled={busy} onclick={() => { confirmingDelete = true; }}>Удалить</button>
            {/if}
          </div>
        {/if}
      </div>
      <div hidden={panelTab !== 'seo'}>
        <SeoFields {title} path={publicPath({ type, locale, slug }, types.defaultLocale, types.types)} excerpt={values.excerpt}
          bind:seo {errors} disabled={blocked} extra={advancedSeo} />
      </div>
    </aside>
    <dialog class="entry-reader" aria-label="Предпросмотр материала" bind:this={previewDialog} onclose={() => { previewHtml = ''; }}>
      <div class="entry-reader-title"><strong>Предпросмотр</strong>
        <button class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => previewDialog?.close()}>Закрыть</button>
      </div>
      {#if previewHtml}<iframe title="Предпросмотр материала" srcdoc={previewHtml} sandbox="allow-same-origin"></iframe>{/if}
    </dialog>
  </div>
{/if}
