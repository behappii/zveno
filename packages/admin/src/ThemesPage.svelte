<script lang="ts">
  import { onMount } from 'svelte';
  import ThemeSettings from './ThemeSettings.svelte';
  import { api, can, session, Toolbar, EmptyState } from './kit/index';
  import { themeMeta, type ThemeView } from './lib/themes';
  let { params: _params }: { params?: Record<string, string> } = $props();
  let themes = $state<ThemeView[]>([]);
  let error = $state('');
  let busy = $state(false);
  let ready = $state(false);
  let confirm = $state<string | null>(null);
  let input = $state<HTMLInputElement>();
  const allowed = $derived(can($session?.user ?? null, 'themes.manage'));
  async function load() { themes = (await api.get<{ themes: ThemeView[] }>('/api/themes')).themes; ready = true; }
  async function action(fn: () => Promise<unknown>) {
    busy = true; error = '';
    try { await fn(); await load(); confirm = null; }
    catch (e) { error = e instanceof Error ? e.message : 'Не удалось выполнить действие'; }
    finally { busy = false; }
  }
  onMount(() => { if (allowed) void action(load); });
  async function upload() {
    const file = input?.files?.[0];
    if (!file) return;
    const form = new FormData(); form.append('file', file);
    await action(() => api.upload('/api/themes', form)); if (input) input.value = '';
  }
</script>

{#if !allowed}
  <EmptyState title="Нет доступа" text="Управлять темами может только администратор." />
{:else}
  <Toolbar title="Темы">
    <input bind:this={input} class="adm-visually-hidden" type="file" accept=".zip" aria-label="Архив темы" onchange={upload} disabled={busy} />
    <button class="zv-btn zv-btn--admin zv-btn--primary" disabled={busy} onclick={() => input?.click()}>Загрузить тему (.zip)</button>
  </Toolbar>
  <div class="adm-themes-content">
    <p>Тема содержит серверный код. Загружайте архивы только от авторов, которым доверяете.</p>
    {#if error}<p role="alert" class="adm-error">{error}</p>{/if}
    {#if !ready}<p role="status">Загрузка</p>{/if}
    <div class="adm-themes-grid">
      {#each themes as theme (theme.name)}
        <article class="zv-theme" class:zv-theme--active={theme.active}>
          <div class="zv-theme__thumb zv-tint-blue adm-theme-thumb" aria-hidden="true">
            <i class="bar" style:background-color={theme.accent ?? 'var(--blue)'}></i><i class="adm-theme-placeholder"></i>
            <div class="adm-theme-columns"><i></i><i></i><i></i></div>
          </div>
          <div class="zv-theme__body">
            <div class="zv-card__head"><h2>{theme.label}</h2>{#if theme.active}<span class="zv-tag zv-tag--solid">Активна</span>{/if}</div>
            <div class="zv-theme__meta">{themeMeta(theme)}</div>
            {#if theme.error}<p role="alert">Ошибка загрузки: {theme.error}</p>{/if}
            {#if !theme.active}
              <div class="zv-theme__actions">
                {#if !theme.error}
                  <a class="zv-btn zv-btn--admin zv-btn--secondary" href={`/?theme=${encodeURIComponent(theme.name)}`} target="_blank" rel="noopener">Предпросмотр</a>
                  <button class="zv-btn zv-btn--admin zv-btn--primary" disabled={busy} onclick={() => action(() => api.post(`/api/themes/${theme.name}/activate`))}>Активировать</button>
                {/if}
              </div>
              {#if confirm === theme.name}
                <p>Удалить тему «{theme.label}»?</p>
                <button class="zv-btn zv-btn--admin zv-btn--danger" disabled={busy} onclick={() => action(() => api.delete(`/api/themes/${theme.name}`))}>Подтвердить удаление</button>
                <button class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy} onclick={() => confirm = null}>Отмена</button>
              {:else}
                <button class="zv-btn zv-btn--admin zv-btn--secondary" disabled={busy} onclick={() => confirm = theme.name}>Удалить</button>
              {/if}
            {/if}
          </div>
        </article>
      {/each}
    </div>
    {#each themes.filter((theme) => theme.active && !theme.error) as theme (`${theme.name}@${theme.version}`)}
      <ThemeSettings {theme} disabled={busy} />
    {/each}
  </div>
{/if}
