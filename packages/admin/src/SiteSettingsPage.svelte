<script lang="ts">
  import type { SiteValues } from '@zveno/module-kit';
  import {
    api, ApiFailure, can, EmptyState, Field, location, navigate,
    session, setNavigationGuard, Toolbar,
  } from './kit/index';

  let { params: _params }: { params?: Record<string, string> } = $props();
  type Settings = { locale: string; locales: string[]; values: SiteValues };
  const endpoint = '/api/settings/site';
  const inputs = [
    { key: 'site.name', label: 'Название сайта', type: 'text' },
    { key: 'site.tagline', label: 'Краткое описание', type: 'text' },
    { key: 'site.description', label: 'Описание сайта', type: 'textarea' },
    { key: 'site.contactEmail', label: 'Контактная почта', type: 'email' },
  ] as const;
  const allowed = $derived(can($session?.user ?? null, 'site.manage'));
  let data = $state<Settings | null>(null);
  let saved = $state<SiteValues | null>(null);
  let busy = $state(false);
  let failure = $state('');
  let notice = $state('');
  let fields = $state<Record<string, string>>({});
  const requested = $derived(new URLSearchParams($location.search).get('locale'));
  let locales: string[] = [];
  let generation = 0;
  const dirty = $derived(inputs.some(({ key }) => data?.values[key] !== saved?.[key]));

  $effect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    setNavigationGuard(() => window.confirm('Есть несохранённые изменения. Уйти без сохранения?'));
    window.addEventListener('beforeunload', warn);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', warn);
    };
  });

  $effect(() => {
    if (allowed) void load(requested);
    return () => { generation++; };
  });

  async function load(locale: string | null) {
    const token = ++generation;
    busy = true;
    data = saved = null;
    fields = {};
    failure = notice = '';
    try {
      // При прямом переходе сначала узнаём поддерживаемые языки сайта.
      const readLocale = (code: string) => api.get<Settings>(endpoint + '/' + encodeURIComponent(code));
      let next = locale && locales.includes(locale) ? await readLocale(locale) : await api.get<Settings>(endpoint);
      if (token !== generation) return;
      if (locale && locale !== next.locale && next.locales.includes(locale)) next = await readLocale(locale);
      if (token !== generation) return;
      locales = next.locales;
      data = next;
      saved = { ...next.values };
    } catch (error) {
      if (token === generation) failure = error instanceof ApiFailure ? error.message : 'Не удалось загрузить настройки.';
    } finally { if (token === generation) busy = false; }
  }

  async function save() {
    if (!data || busy || !dirty) return;
    const token = generation;
    busy = true;
    failure = notice = '';
    fields = {};
    try {
      const result = await api.put<{ values: SiteValues }>(endpoint + '/' + encodeURIComponent(data.locale), { values: data.values });
      if (token !== generation) return;
      data.values = result.values;
      saved = { ...result.values };
      notice = 'Настройки сохранены.';
    } catch (error) {
      if (token !== generation) return;
      failure = error instanceof ApiFailure ? error.message : 'Не удалось сохранить настройки.';
      if (error instanceof ApiFailure) fields = error.fields ?? {};
    } finally { if (token === generation) busy = false; }
  }
</script>

{#if !allowed}
  <EmptyState title="Нет доступа" text="У вашей роли нет права управлять настройками сайта." />
{:else}
  <Toolbar title="Настройки сайта">
    <button class="zv-btn zv-btn--admin zv-btn--primary" disabled={!dirty || busy} onclick={save}>Сохранить</button>
  </Toolbar>
  {#if failure}<p role="alert" class="adm-error">{failure}</p>{/if}
  {#if notice}<p role="status" class="adm-notice">{notice}</p>{/if}
  {#if data}
    <section class="zv-panel adm-site-form" aria-label="Настройки сайта">
      {#if data.locales.length > 1}
        <label class="zv-field">Язык
          <select aria-label="Язык" class="zv-input" value={data.locale} disabled={busy}
            onchange={(event) => {
              const next = event.currentTarget.value;
              event.currentTarget.value = data!.locale;
              navigate('/admin/settings?locale=' + encodeURIComponent(next));
            }}>
            {#each data.locales as code}<option value={code}>{code.toUpperCase()}</option>{/each}
          </select>
        </label>
      {/if}
      {#each inputs as input (input.key)}
        <Field label={input.label} type={input.type} value={data.values[input.key]} disabled={busy}
          onvalue={(value) => { if (data) data.values[input.key] = String(value); notice = ''; }}
          error={fields['values.' + input.key]} />
      {/each}
    </section>
  {:else if failure}
    <div><button class="zv-btn zv-btn--admin zv-btn--secondary" onclick={() => load(requested)}>Повторить загрузку</button></div>
  {:else}
    <p role="status">Загрузка</p>
  {/if}
{/if}
