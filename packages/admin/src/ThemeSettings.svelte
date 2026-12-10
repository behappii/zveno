<script lang="ts">
  import { onMount } from 'svelte';
  import { api, MediaPicker } from './kit/index';
  import { ApiFailure } from './lib/api';
  import { contrastWarnings, formatRatio } from './lib/color';
  import type { ThemeView, ThemeSettingsResponse, ResolvedLogo } from './lib/themes';
  import type { MediaItem } from './lib/media';
  import './theme-settings.css';

  let { theme, disabled = false }: { theme: ThemeView; disabled?: boolean } = $props();
  let data = $state<ThemeSettingsResponse | null>(null);
  let values = $state<ThemeSettingsResponse['values']>({});
  let logos = $state<Record<string, ResolvedLogo>>({});
  let colors = $state<Record<string, string>>({});
  let custom = $state<Record<string, boolean>>({});
  let fields = $state<Record<string, string>>({});
  let busy = $state(false);
  let error = $state('');
  let notice = $state('');
  let pickerOpen = $state(false);
  let logoKey = $state('');
  const endpoint = $derived(`/api/themes/${encodeURIComponent(theme.name)}`);
  const locked = $derived(disabled || busy);
  function apply(next: ThemeSettingsResponse) {
    data = next; values = { ...next.values }; logos = {}; colors = {}; custom = {};
    for (const [key, field] of Object.entries(next.fields)) {
      const resolved = next.resolved[key];
      if (field.type === 'color') {
        colors[key] = typeof resolved === 'string' ? resolved : field.default;
        custom[key] = !field.presets.some((preset) => preset.value.toUpperCase() === colors[key].toUpperCase());
      } else if (resolved && typeof resolved !== 'string') logos[key] = resolved;
    }
  }
  function fail(failure: unknown) {
    error = failure instanceof Error ? failure.message : 'Не удалось сохранить настройки.';
    if (failure instanceof ApiFailure) fields = failure.fields ?? {};
  }
  async function load() {
    busy = true; error = '';
    try { apply(await api.get<ThemeSettingsResponse>(`${endpoint}/settings`)); }
    catch (failure) { fail(failure); }
    finally { busy = false; }
  }
  onMount(load);
  function setColor(key: string, value: string) {
    colors[key] = value; values[key] = value; notice = ''; delete fields[key]; delete fields[`values.${key}`];
  }
  function chooseLogo(item: MediaItem) {
    values[logoKey] = { kind: 'media', id: item.id };
    logos[logoKey] = { src: item.url, width: item.width, height: item.height, alt: Object.values(item.alt)[0] ?? '' };
    notice = '';
  }
  async function uploadLogo(key: string, input: HTMLInputElement) {
    const file = input.files?.[0]; if (!file) return;
    busy = true; error = ''; notice = ''; fields = {};
    try {
      const form = new FormData(); form.append('file', file);
      const result = await api.upload<{ logo: { kind: 'svg'; key: string; width: number; height: number }; url: string }>(`${endpoint}/logo`, form);
      values[key] = result.logo;
      logos[key] = { src: result.url, width: result.logo.width, height: result.logo.height, alt: '' };
    } catch (failure) { fail(failure); }
    finally { busy = false; input.value = ''; }
  }
  async function save(event: SubmitEvent) {
    event.preventDefault(); fields = {}; error = ''; notice = '';
    for (const [key, value] of Object.entries(colors)) {
      if (!/^#[\da-f]{6}$/i.test(value)) fields[key] = 'Введите цвет в формате #RRGGBB.';
    }
    if (Object.keys(fields).length) return;
    busy = true;
    try {
      apply(await api.put<ThemeSettingsResponse>(`${endpoint}/settings`, { values }));
      notice = 'Настройки сохранены.';
    } catch (failure) { fail(failure); }
    finally { busy = false; }
  }
</script>

<section class="adm-theme-settings" aria-labelledby="theme-settings-title" aria-busy={busy}>
  <h2 id="theme-settings-title">Настройки темы {theme.label}</h2>
  {#if error}<p role="alert" class="adm-error">{error}</p>{/if}
  {#if !data}
    {#if busy}<p role="status">Загрузка настроек</p>{:else}<button class="zv-btn zv-btn--admin zv-btn--secondary" onclick={load} disabled={disabled}>Повторить загрузку</button>{/if}
  {:else}
    <form onsubmit={save} class="adm-theme-settings__form">
      {#each Object.entries(data.fields) as [key, field] (key)}
        {@const fieldError = fields[key] ?? fields[`values.${key}`]}
        <fieldset class="adm-theme-settings__field" disabled={locked} aria-describedby={fieldError ? `theme-${key}-error` : undefined}>
          <legend class="zv-field">{field.label}</legend>
          {#if field.type === 'color'}
            {@const valid = /^#[\da-f]{6}$/i.test(colors[key] ?? '')}
            <div class="zv-swatches">
              {#each field.presets as preset}
                <button class="zv-swatch" type="button" aria-label={preset.label} aria-pressed={!custom[key] && colors[key]?.toUpperCase() === preset.value.toUpperCase()} style:background-color={preset.value} onclick={() => { custom[key] = false; setColor(key, preset.value); }}></button>
              {/each}
              <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" aria-pressed={custom[key] ?? false} onclick={() => custom[key] = true}>Свой цвет</button>
            </div>
            {#if custom[key]}
              <div class="adm-theme-settings__actions">
                <label class="zv-field">Цвет #RRGGBB<input class="zv-input" value={colors[key]} maxlength="7" spellcheck="false" aria-invalid={!!fieldError || !valid} aria-describedby={fieldError ? `theme-${key}-error` : undefined} oninput={(event) => setColor(key, event.currentTarget.value)} /></label>
                <label class="zv-field">Выбрать цвет<input class="adm-theme-settings__color" type="color" value={valid ? colors[key] : field.default} oninput={(event) => setColor(key, event.currentTarget.value.toUpperCase())} /></label>
              </div>
            {/if}
            {#if valid}
              {#each contrastWarnings(colors[key], field.contrastWith) as warning}
                <p role="status">{warning.against.toUpperCase() === '#FFFFFF' ? 'На этом цвете белый текст кнопок читается плохо' : 'Ссылки этого цвета на фоне страницы будут бледными'}: контраст {formatRatio(warning.ratio)}, нужно хотя бы 4,5 : 1.</p>
              {/each}
              <div class="adm-theme-settings__preview" style:background-color={field.contrastWith.find((color) => color.toUpperCase() !== '#FFFFFF') ?? '#FFFFFF'}>
                <h3 style:color={colors[key]}>Пример заголовка</h3>
                <a href="/" target="_blank" rel="noopener" style:color={colors[key]}>Ссылка на страницу</a>
                <button class="zv-btn zv-btn--admin adm-theme-settings__example" type="button" style:background-color={colors[key]}>Пример кнопки</button>
              </div>
            {/if}
          {:else}
            {#if logos[key]}<img class="adm-theme-settings__logo" src={logos[key].src} width={logos[key].width} height={logos[key].height} alt={logos[key].alt} />{/if}
            <div class="adm-theme-settings__actions">
              <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { logoKey = key; pickerOpen = true; }}>Выбрать из медиатеки</button>
              <label class="zv-btn zv-btn--admin zv-btn--secondary">Загрузить SVG<input class="adm-visually-hidden" type="file" accept=".svg,image/svg+xml" aria-label="Загрузить SVG" onchange={(event) => uploadLogo(key, event.currentTarget)} /></label>
              <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { values[key] = null; logos[key] = { ...field.default, src: `/themes/${encodeURIComponent(theme.name)}/${encodeURIComponent(theme.version)}/assets/${field.default.src}`, alt: '' }; notice = ''; }}>Вернуть логотип темы</button>
            </div>
          {/if}
          {#if fieldError}<p id={`theme-${key}-error`} class="adm-error" role="alert">{fieldError}</p>{/if}
        </fieldset>
      {/each}
      <div><button class="zv-btn zv-btn--admin zv-btn--primary" disabled={locked} type="submit">Сохранить</button></div>
      {#if notice}<p role="status">{notice}</p>{/if}
    </form>
  {/if}
</section>
<MediaPicker bind:open={pickerOpen} onselect={chooseLogo} />
