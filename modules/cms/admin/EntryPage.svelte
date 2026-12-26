<script lang="ts">
  import { onDestroy, onMount, untrack, type Snippet } from 'svelte';
  import {
    ApiFailure, EmptyState, Field, api, can, link, location, navigate, session, setNavigationGuard,
  } from '../../../packages/admin/src/kit/index';
  import { roleAtLeast } from '../../../packages/module-kit/src/index';
  import SeoFields from './SeoFields.svelte';
  import BlockEditor from './blocks/BlockEditor.svelte';
  import { clearBlockErrors, fromEditorBlocks, toEditorBlocks, type BlockInfo, type EditorBlock } from './lib/blocks';
  import { inputType, toData, toFormValues, type FormValue } from './lib/fields';
  import { adminEntryPath } from '../src/paths';
  import { contentSection } from './lib/sections';
  import { statusLabel, statusTone } from './lib/labels';
  import { slugify } from './lib/translit';
  import type { BlocksResponse, EntryDetails, EntrySeoContext, EntrySidebarContext, EntryTermsContext, TypesResponse, VisualEntryContext } from './lib/types';

  let { params, sidebar, termPicker, advancedSeo, visualEditor }: {
    params: Record<string, string>;
    visualEditor?: Snippet<[VisualEntryContext]>;
    sidebar?: Snippet<[EntrySidebarContext]>;
    termPicker?: Snippet<[EntryTermsContext]>;
    advancedSeo?: Snippet<[EntrySeoContext]>;
  } = $props();
  // Страница пересоздаётся при смене адреса (App.svelte, {#key path}), поэтому id читается один раз.
  const entryId = untrack(() => params.id);
  const isNew = entryId === undefined;
  const section = untrack(() => contentSection($location.pathname));
  const listPath = section.base;

  let types = $state<TypesResponse | null>(null);
  let blockInfos = $state<BlockInfo[]>([]);
  let blocks = $state<EditorBlock[]>([]);
  let entry = $state<EntryDetails | null>(null);
  let missing = $state(false);

  let seo = $state<EntryDetails['seo']>({ noindex: false });
  let title = $state('');
  let slug = $state('');
  let slugTouched = $state(!isNew);
  let type = $state(section.type);
  let locale = $state('');
  let termIds = $state<number[]>([]);
  let values = $state<Record<string, FormValue>>({});

  let errors = $state<Record<string, string>>({});
  let failure = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  let visual = $state(false);
  let confirmingDelete = $state(false);

  const user = $derived($session?.user ?? null);
  const definition = $derived(types?.types.find((item) => item.name === type) ?? null);
  const isEditor = $derived(user ? roleAtLeast(user.role, 'editor') : false);
  const ownDraft = $derived(Boolean(entry && user && entry.authorId === user.id && entry.status === 'draft'));
  const canEdit = $derived(can(user, 'entries.edit') && (isNew || isEditor || ownDraft));
  const canPublish = $derived(!isNew && can(user, 'entries.publish'));
  const canDelete = $derived(!isNew && can(user, 'entries.delete') && (isEditor || ownDraft));
  const publishFirst = $derived(canPublish && (entry?.status === 'draft' || entry?.hasUnpublishedChanges === true));

  // Снимок сохранённого состояния формы: по нему узнаём о несохранённых правках.
  let snapshot = $state<string | null>(null);
  const current = () => JSON.stringify({ title, slug, locale, type, termIds, seo, data: values, blocks: fromEditorBlocks(blocks) });
  const dirty = $derived(snapshot !== null && current() !== snapshot);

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
  onDestroy(() => setNavigationGuard(null));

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
    blocks = toEditorBlocks(next.blocks, blockInfos);
    snapshot = current();
  }

  onMount(async () => {
    try {
      [types, { blocks: blockInfos }] = await Promise.all([
        api.get<TypesResponse>('/api/cms/types'),
        api.get<BlocksResponse>('/api/cms/blocks'),
      ]);
      if (isNew) {
        const wanted = new URLSearchParams(window.location.search).get('locale');
        locale = wanted && types.locales.includes(wanted) ? wanted : types.defaultLocale;
        type = section.type;
        values = toFormValues(fieldsOf(type), {});
        snapshot = current();
      } else {
        const loaded = await api.get<EntryDetails>(`/api/cms/entries/${encodeURIComponent(entryId ?? '')}`);
        const canonical = adminEntryPath(loaded.type, loaded.id);
        if (canonical !== window.location.pathname) {
          navigate(canonical + window.location.search, { replace: true });
          return;
        }
        fill(loaded);
      }
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 404 || error.status === 400)) missing = true;
      else failure = error instanceof ApiFailure ? error.message : `Не удалось загрузить ${section.type === 'page' ? 'страницу' : 'запись'}.`;
    }
  });

  function onTitle(event: Event) {
    title = (event.currentTarget as HTMLInputElement).value;
    if (!slugTouched) slug = slugify(title);
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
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
      } else {
        failure = 'Не удалось выполнить действие. Повторите попытку.';
      }
    } finally {
      busy = false;
    }
  }

  // Возвращает данные формы или null, если их нельзя отправлять.
  function collect(): Record<string, unknown> | null {
    const collected = toData(definition?.fields ?? [], values);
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
      ...(termPicker ? { termIds } : {}),
    };
  }

  const save = () => run(async () => {
    const data = collect();
    if (!data) return;
    if (isNew) {
      const created = await api.post<EntryDetails>('/api/cms/entries', { type, locale, title, slug, data, ...editorialFields(), blocks: fromEditorBlocks(blocks) });
      snapshot = current();
      setNavigationGuard(null);
      navigate(`${listPath}/${created.id}`, { replace: true });
    } else if (entry) {
      fill(await api.patch<EntryDetails>(`/api/cms/entries/${entry.id}`, { title, slug, data, ...editorialFields(), blocks: fromEditorBlocks(blocks), expectedUpdatedAt: entry.updatedAt }));
      notice = 'Сохранено';
    }
  });

  // Публикация сначала сохраняет форму: на сайт уходит то, что видно на экране.
  const publish = () => run(async () => {
    if (!entry) return;
    const data = collect();
    if (!data) return;
    fill(await api.patch<EntryDetails>(`/api/cms/entries/${entry.id}`, { title, slug, data, ...editorialFields(), blocks: fromEditorBlocks(blocks), expectedUpdatedAt: entry.updatedAt }));
    fill(await api.post<EntryDetails>(`/api/cms/entries/${entry.id}/publish`, { expectedUpdatedAt: entry.updatedAt }));
    notice = 'Опубликовано';
  });

  async function updateEntry(action: () => Promise<EntryDetails>, message: string) {
    if (!entry || !canEdit || busy) return;
    await run(async () => {
      fill(await action());
      notice = message;
    });
  }

  function unpublish() {
    if (!entry || busy || (dirty && !window.confirm('Есть несохранённые изменения. Снять запись с публикации без сохранения?'))) return;
    const { id, updatedAt } = entry;
    return run(async () => {
      fill(await api.post<EntryDetails>(`/api/cms/entries/${id}/unpublish`, { expectedUpdatedAt: updatedAt }));
      notice = 'Снято с публикации';
    });
  }

  const remove = () => run(async () => {
    if (!entry) return;
    const back = `${listPath}?locale=${entry.locale}`;
    try {
      await api.delete(`/api/cms/entries/${entry.id}`);
    } catch (error) {
      confirmingDelete = false;
      throw error;
    }
    setNavigationGuard(null);
    navigate(back);
  });

</script>

{#if missing}
  <EmptyState title={section.missing} text="Возможно, её удалили или адрес введён с ошибкой.">
    <a class="zv-btn zv-btn--secondary" href={listPath} use:link>{section.all}</a>
  </EmptyState>
{:else if !types || (!isNew && !entry)}
  {#if failure}
    <p class="adm-error" role="alert">{failure}</p>
  {:else}
    <p class="adm-loading" role="status">Загрузка</p>
  {/if}
{:else}
  <div class="adm-editor">
    <form id="entry-form" class="adm-editor__main" novalidate onsubmit={(event) => { event.preventDefault(); save(); }}>
      <a class="zv-navlink adm-back" href={`${listPath}?locale=${locale}`} use:link>{section.back}</a>

      <input
        class="zv-input zv-input--title"
        type="text"
        aria-label={section.titleInput}
        placeholder={section.titleInput}
        value={title}
        disabled={!canEdit || busy}
        aria-invalid={errors.title ? 'true' : undefined}
        aria-describedby={errors.title ? 'entry-title-error' : undefined}
        oninput={onTitle}
      />
      {#if errors.title}<span class="adm-field-error" id="entry-title-error" role="alert">{errors.title}</span>{/if}

      <div class="adm-grid">
        <Field
          label="Адрес"
          bind:value={slug}
          error={errors.slug ?? null}
          disabled={!canEdit || busy}
          onedit={() => { slugTouched = true; }}
        />
        {#if isNew && types.locales.length > 1}
          <div class="zv-field">Тип<span class="adm-static">{definition?.label ?? type}</span></div>
          <Field
            label="Язык"
            type="select"
            bind:value={locale}
            onedit={() => { termIds = []; }}
            disabled={!canEdit || busy}
            error={errors.locale ?? null}
            options={types.locales.map((code) => ({ value: code, label: code.toUpperCase() }))}
          />
        {:else}
          <div class="zv-field">Тип<span class="adm-static">{definition?.label ?? type}</span></div>
          <div class="zv-field">Язык<span class="adm-static">{locale.toUpperCase()}</span></div>
        {/if}
      </div>

      {#each definition?.fields ?? [] as field (field.name)}
        <Field
          label={field.label}
          type={inputType(field.type)}
          bind:value={values[field.name]}
          error={errors[`data.${field.name}`] ?? null}
          disabled={!canEdit || busy}
        />
      {/each}
      {#if errors.data}<p class="adm-error" role="alert">{errors.data}</p>{/if}

      {#if visualEditor && entry && canEdit}
        <div class="adm-actions">
          <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" aria-haspopup="dialog"
            disabled={busy} onclick={() => { visual = true; }}>Визуальный редактор</button>
        </div>
      {/if}
      {#if !visual}
        <BlockEditor
          bind:blocks
          infos={blockInfos}
          {errors}
          {locale}
          disabled={!canEdit || busy}
          onchange={() => { errors = clearBlockErrors(errors); }}
        />
      {/if}
      <SeoFields bind:seo {errors} disabled={!canEdit || busy} extra={advancedSeo} />
    </form>

    <aside class="adm-editor__side">
      {@render termPicker?.({
        taxonomies: types.taxonomies, type, locale, termIds, disabled: !canEdit || busy,
        error: errors.termIds,
        setTermIds: (ids) => { termIds = ids; },
      })}
      <section class="zv-panel">
        <div class="zv-panel__head">
          <h2>Публикация</h2>
          <span class={`zv-tag zv-tag--sm zv-tag--md zv-tag--${statusTone(entry?.status ?? 'draft')}`}>
            {entry ? statusLabel(entry.status) : section.newLabel}
          </span>
        </div>

        {#if entry?.status === 'published' && entry.hasUnpublishedChanges}<p class="adm-notice" role="status">Есть неопубликованные изменения.</p>{/if}
        {#if notice}<p class="adm-notice" role="status">{notice}</p>{/if}
        {#if failure}<p class="adm-error" role="alert">{failure}</p>{/if}
        {#if !canEdit}
          <p class="zv-count">Автор может менять только свои черновики.</p>
        {/if}

        <div class="adm-actions">
          {#if publishFirst}
            <button class="zv-btn zv-btn--admin zv-btn--primary" type="button" disabled={busy} onclick={publish}>
              {entry?.status === 'published' ? 'Опубликовать изменения' : 'Опубликовать'}
            </button>
          {/if}
          {#if canEdit}
            <button
              class={`zv-btn zv-btn--admin ${publishFirst ? 'zv-btn--secondary' : 'zv-btn--primary'}`}
              type="submit"
              form="entry-form"
              disabled={busy}
            >Сохранить</button>
          {/if}
          {#if canPublish && entry?.status === 'published'}
            <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy} onclick={unpublish}>
              Снять с публикации
            </button>
          {/if}
        </div>

        {#if entry && canEdit}
          {#if dirty}
            <p class="zv-count">Сохраните изменения, чтобы открыть предпросмотр.</p>
          {:else if !busy}
            <a class="zv-btn zv-btn--admin zv-btn--secondary" href={`/preview/cms/${entry.id}`} target="_blank" rel="noopener noreferrer">Предпросмотр</a>
          {/if}
        {/if}

        {#if entry?.status === 'published'}
          <a class="zv-link" href={entry.publicPath} target="_blank" rel="noopener">Открыть на сайте</a>
        {/if}

        {#if canDelete}
          <div class="adm-actions">
            {#if confirmingDelete}
              <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} onclick={remove}>
                Удалить безвозвратно
              </button>
              <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { confirmingDelete = false; }}>
                Отмена
              </button>
            {:else}
              <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" onclick={() => { confirmingDelete = true; }}>
                Удалить
              </button>
            {/if}
          </div>
        {/if}
      </section>

      {#if entry}{@render sidebar?.({ entry, user, canEdit, busy, dirty, locales: types.locales, listPath, draftSlug: slug, run, updateEntry })}{/if}

    </aside>
  </div>
  {#if visual && entry && canEdit && visualEditor}
    {@render visualEditor({
      entry, title, slug, data: toData(definition?.fields ?? [], values).data,
      blocks: fromEditorBlocks(blocks), errors, busy, dirty, failure, notice,
      onchange: (next) => {
        blocks = toEditorBlocks(next, blockInfos);
        errors = clearBlockErrors(errors);
        notice = null;
      },
      onclose: () => { visual = false; },
      onsave: save, onpublish: canPublish ? publish : undefined,
    })}
  {/if}
{/if}
