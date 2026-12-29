<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { ApiFailure, EmptyState, Field, MediaGrid, MediaUpload, Toolbar, api, can, link, session, setNavigationGuard } from './kit/index';
  import { defaultAlt, mediaCaption, thumbnailUrl, type MediaItem, type MediaPageResult } from './lib/media';

  // Параметры маршрута оболочка передаёт всем страницам; у этой их нет.
  let {}: { params?: Record<string, string> } = $props();

  const user = $derived($session?.user ?? null);
  const canUpload = $derived(can(user, 'media.upload'));
  const canDelete = $derived(can(user, 'media.delete'));
  // Автор правит описание только своих файлов, редактор — любых.
  const canEdit = (item: MediaItem) => can(user, 'media.edit') || (user !== null && item.uploadedBy === user.id);

  let query = $state('');
  let page = $state(1);
  let result = $state<MediaPageResult | null>(null);
  let loadError = $state<string | null>(null);
  let selectedId = $state<number | null>(null);
  let detail = $state<MediaItem | null>(null);
  let usageUnavailable = $state(false);
  let alt = $state<Record<string, string>>({});
  let altErrors = $state<Record<string, string>>({});
  let notice = $state<string | null>(null);
  let failure = $state<string | null>(null);
  let saving = $state(false);
  let confirming = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listId = 0;
  let detailId = 0;

  const locales = $derived(result?.locales ?? []);
  const pages = $derived(result ? Math.max(1, Math.ceil(result.total / result.perPage)) : 1);

  async function load() {
    const id = ++listId;
    loadError = null;
    try {
      const params = new URLSearchParams({ page: String(page), perPage: '24' });
      if (query.trim()) params.set('q', query.trim());
      const next = await api.get<MediaPageResult>(`/api/media?${params}`);
      if (id !== listId) return;
      // После удаления последней плитки страницы показываем последнюю из оставшихся.
      if (next.items.length === 0 && next.total > 0 && page > 1) {
        page = Math.ceil(next.total / next.perPage);
        await load();
        return;
      }
      result = next;
    } catch (error) {
      if (id === listId) loadError = error instanceof ApiFailure ? error.message : 'Не удалось загрузить медиатеку.';
    }
  }

  // Правки alt, ещё не сохранённые на сервере.
  const dirty = $derived(detail !== null && locales.some((code) => (alt[code] ?? '') !== (detail!.alt[code] ?? '')));
  const leaveMessage = 'Есть несохранённые изменения описания. Уйти без сохранения?';
  const warnOnUnload = (event: BeforeUnloadEvent) => event.preventDefault();

  $effect(() => {
    if (!dirty) return;
    setNavigationGuard(() => window.confirm(leaveMessage));
    window.addEventListener('beforeunload', warnOnUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', warnOnUnload);
    };
  });
  // Отложенный поиск не должен сработать после ухода со страницы (например, после выхода из системы).
  onDestroy(() => {
    setNavigationGuard(null);
    clearTimeout(timer);
  });

  async function pickTile(item: MediaItem) {
    if (item.id === selectedId) return;
    if (dirty && !window.confirm(leaveMessage)) return;
    await select(item);
  }

  async function select(item: MediaItem) {
    selectedId = item.id;
    confirming = false;
    notice = null;
    altErrors = {};
    alt = { ...item.alt };
    await loadDetail(item);
  }

  async function loadDetail(item: MediaItem) {
    const id = ++detailId;
    // Удаление доступно только после успешной проверки актуальных ссылок.
    detail = { ...item, usage: undefined };
    usageUnavailable = false;
    failure = null;
    try {
      const full = await api.get<MediaItem>(`/api/media/${item.id}`);
      if (id === detailId) detail = full;
    } catch (error) {
      if (id !== detailId) return;
      usageUnavailable = true;
      if (error instanceof ApiFailure) failure = error.message;
    }
  }

  function search(value: string) {
    query = value;
    clearTimeout(timer);
    timer = setTimeout(() => { page = 1; load(); }, 250);
  }

  async function uploaded(items: MediaItem[]) {
    page = 1;
    await load();
    if (items.length > 0) await pickTile(items[0]);
  }

  async function save() {
    if (!detail || saving) return;
    saving = true;
    notice = null;
    failure = null;
    altErrors = {};
    try {
      const body: Record<string, string> = {};
      for (const code of locales) body[code] = alt[code] ?? '';
      const updated = await api.patch<MediaItem>(`/api/media/${detail.id}`, { alt: body });
      detail = { ...updated, usage: detail.usage };
      alt = { ...updated.alt };
      notice = 'Описание сохранено.';
      await load();
    } catch (error) {
      if (error instanceof ApiFailure) {
        failure = error.message;
        const next: Record<string, string> = {};
        for (const key of Object.keys(error.fields ?? {})) next[key.replace(/^alt\./, '')] = error.fields![key];
        altErrors = next;
      } else failure = 'Не удалось сохранить описание.';
    } finally {
      saving = false;
    }
  }

  async function remove() {
    const target = detail;
    if (!target || saving) return;
    saving = true;
    failure = null;
    try {
      await api.delete(`/api/media/${target.id}`);
      detail = null;
      selectedId = null;
      confirming = false;
      notice = null;
      await load();
    } catch (error) {
      if (target.id !== selectedId) return;
      confirming = false;
      const message = error instanceof ApiFailure ? error.message : 'Не удалось удалить файл.';
      // Только конфликт использования требует свежего списка ссылок. Сохраняем локальный alt.
      if (error instanceof ApiFailure && error.status === 409 && error.code === 'conflict') await loadDetail(target);
      if (target.id === selectedId) failure = message;
    } finally {
      saving = false;
    }
  }

  onMount(load);

  const used = $derived((detail?.usage?.length ?? 0) > 0);
</script>

<Toolbar title="Медиа">
  <input class="zv-input zv-input--search" type="search" aria-label="Поиск по имени файла" placeholder="Поиск по имени"
    value={query} oninput={(event) => search(event.currentTarget.value)} />
</Toolbar>

<div class="adm-editor">
  <div class="adm-editor__main">
    {#if canUpload}<MediaUpload onuploaded={uploaded} />{/if}
    {#if loadError}<p class="adm-error" role="alert">{loadError}</p>{/if}
    {#if result && result.items.length > 0}
      <MediaGrid items={result.items} {selectedId} onselect={pickTile} />
      {#if pages > 1}
        <div class="adm-pager">
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page <= 1}
            onclick={() => { page -= 1; load(); }}>Назад</button>
          <span class="zv-count">Страница {page} из {pages}</span>
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={page >= pages}
            onclick={() => { page += 1; load(); }}>Вперёд</button>
        </div>
      {/if}
    {:else if result}
      <EmptyState
        title={query.trim() ? 'Ничего не найдено' : 'Медиатека пуста'}
        text={query.trim() ? 'По этому запросу файлов нет. Измените запрос.' : 'Загруженные картинки появятся здесь.'}
      />
    {/if}
  </div>

  <aside class="adm-editor__side" aria-label="Свойства файла">
    <section class="zv-panel">
      {#if detail}
        <div class="zv-panel__head"><h2>Свойства файла</h2></div>
        <div class="zv-media__thumb zv-tint-soft adm-media-preview">
          <img class="adm-media-img" src={thumbnailUrl(detail)} alt={defaultAlt(detail, locales[0] ?? '')} />
        </div>
        <dl class="zv-kv">
          <dt>Имя</dt><dd class="adm-wrap">{detail.originalName}</dd>
          <dt>Размер</dt><dd>{mediaCaption(detail)}</dd>
        </dl>
        {#each locales as code (code)}
          <Field
            label={`Описание для незрячих (alt), ${code.toUpperCase()}`}
            type="textarea"
            value={alt[code] ?? ''}
            disabled={!canEdit(detail)}
            error={altErrors[code] ?? null}
            onvalue={(next) => { alt = { ...alt, [code]: String(next) }; notice = null; }}
          />
        {/each}
        <div class="adm-usage">
          {#if usageUnavailable}
            <p class="adm-error" role="alert">Не удалось проверить, где используется файл.</p>
            <button type="button" class="zv-btn zv-btn--admin zv-btn--secondary" disabled={saving}
              onclick={() => { if (detail) void loadDetail(detail); }}>Проверить ещё раз</button>
          {:else if detail.usage === undefined}
            <p class="zv-count">Проверяем, где используется файл…</p>
          {:else if detail.usage.length === 0}
            <p class="zv-count">Нигде не используется.</p>
          {:else}
            <p class="zv-count">Используется: {detail.usage.length}</p>
            <ul class="adm-usage__list">
              {#each detail.usage as place}
                <li>
                  {#if place.href}<a href={place.href} use:link>{place.label}</a>{:else}{place.label}{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
        {#if notice}<p class="adm-notice" role="status">{notice}</p>{/if}
        {#if failure}<p class="adm-error" role="alert">{failure}</p>{/if}
        <div class="adm-actions">
          {#if canEdit(detail)}
            <button class="zv-btn zv-btn--admin zv-btn--primary" type="button" disabled={saving} onclick={save}>Сохранить</button>
          {/if}
          {#if canDelete && !confirming}
            <button class="zv-btn zv-btn--admin zv-btn--danger" type="button"
              disabled={saving || detail.usage === undefined || used} aria-describedby={used ? 'adm-delete-hint' : undefined}
              onclick={() => { confirming = true; }}>Удалить</button>
          {/if}
        </div>
        {#if canDelete && used}
          <p class="zv-count" id="adm-delete-hint">Файл используется, поэтому удалить его нельзя. Сначала уберите его оттуда, где он используется.</p>
        {/if}
        {#if confirming}
          <div class="adm-actions">
            <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={saving} onclick={remove}>Удалить без возврата</button>
            <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { confirming = false; }}>Отмена</button>
          </div>
        {/if}
      {:else}
        <div class="zv-panel__head"><h2>Свойства файла</h2></div>
        <p class="zv-count">Выберите файл в сетке, чтобы увидеть его свойства и описание.</p>
      {/if}
    </section>
  </aside>
</div>
