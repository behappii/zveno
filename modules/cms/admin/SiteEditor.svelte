<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { api, can, session, Field, Toolbar, EmptyState, setNavigationGuard, canLeave, location } from '../../../packages/admin/src/kit/index';
  import type { SiteSettings, MenuItem } from '../src/site/types';
  import type { TypesResponse, EntryList } from './lib/types';
  let { mode }: { mode: 'site' | 'menus' } = $props();
  const allowed = $derived(can($session?.user ?? null, 'site.manage'));
  let config = $state<TypesResponse | null>(null);
  let locale = $state('');
  let data = $state<SiteSettings | null>(null);
  let snapshot = $state('');
  let busy = $state(false);
  let failure = $state('');
  let fields = $state<Record<string,string>>({});
  let placement = $state<'header'|'footer'>('header');
  let entries = $state<EntryList | null>(null);
  let selectedEntries = $state<Record<number, {title:string;locale:string;status:string}>>({});
  let search = $state('');
  let page = $state(1);
  let active = true;
  let generation = 0;
  const dirty = $derived(data !== null && JSON.stringify(data) !== snapshot);
  const unload = (event: BeforeUnloadEvent) => event.preventDefault();
  $effect(() => {
    if (!dirty) return;
    setNavigationGuard(() => window.confirm('Есть несохранённые изменения. Уйти без сохранения?'));
    window.addEventListener('beforeunload', unload);
    return () => { setNavigationGuard(null); window.removeEventListener('beforeunload', unload); };
  });
  onDestroy(() => { active = false; generation++; });
  async function load(code: string) {
    const token = ++generation; data = null; failure = ''; fields = {}; entries = null; search = ''; page = 1;
    try { const result = await api.get<SiteSettings>(`/api/cms/site/${encodeURIComponent(code)}`); if (active && token === generation) { locale = code; data = result; snapshot = JSON.stringify(result); } }
    catch (e) { if (active && token === generation) failure = e instanceof Error ? e.message : 'Не удалось загрузить настройки'; }
  }
  onMount(async () => {
    if (!allowed) return;
    try { config = await api.get<TypesResponse>('/api/cms/types'); if (!active) return; const requested = new URLSearchParams($location.search).get('locale'); await load(config.locales.find((v) => v === requested) ?? config.defaultLocale); }
    catch (e) { if (active) failure = String(e); }
  });
  async function changeLocale(value: string | boolean) {
    if (busy || !canLeave(String(value))) return;
    await load(String(value));
  }
  $effect(() => {
    if (!allowed || !data || !locale || mode !== 'menus') return;
    const code = locale; const query = search; const number = page; let current = true;
    api.get<EntryList>(`/api/cms/entries?locale=${encodeURIComponent(code)}&q=${encodeURIComponent(query)}&page=${number}&perPage=20`).then((result) => { if (current) entries = result; }).catch((e) => { if (current) failure = String(e); });
    return () => { current = false; };
  });
  $effect(() => {
    if (!data || mode !== 'menus') return;
    const ids = [...data.menus.header, ...data.menus.footer].flatMap((item) => item.target.kind === 'entry' && item.target.entryId > 0 ? [item.target.entryId] : []);
    let current = true;
    Promise.all(ids.map(async (id) => { try { return [id, await api.get<{title:string;locale:string;status:string}>(`/api/cms/entries/${id}`)] as const; } catch { return null; } })).then((rows) => { if (current) selectedEntries = Object.fromEntries(rows.filter((row) => row !== null)); });
    return () => { current = false; };
  });
  async function save() {
    if (!data || busy) return;
    busy = true; failure = ''; fields = {};
    try { const result = await api.put<SiteSettings>(`/api/cms/site/${encodeURIComponent(locale)}`, data); if (active) { data = result; snapshot = JSON.stringify(result); } }
    catch (e) { if (active) { failure = e instanceof Error ? e.message : 'Не удалось сохранить'; fields = (e as { fields?: Record<string,string> }).fields ?? {}; } }
    finally { if (active) busy = false; }
  }
  function add() { data?.menus[placement].push({ id: crypto.randomUUID(), label: '', target: { kind: 'url', href: '' } }); }
  function move(index: number, delta: number) { if (!data) return; const list = data.menus[placement]; [list[index], list[index+delta]] = [list[index+delta], list[index]]; }
  function target(item: MenuItem, value: string | boolean) { item.target = value === 'url' ? { kind: 'url', href: '' } : { kind: 'entry', entryId: 0 }; }
  function entryOptions(item: MenuItem) {
    const options = (entries?.items ?? []).filter((entry) => entry.locale === locale).map((entry) => ({ value: String(entry.id), label: `${entry.title} · ${entry.locale.toUpperCase()} · ${entry.status}` }));
    if (item.target.kind === 'entry' && item.target.entryId && !options.some((o) => o.value === String((item.target as {entryId:number}).entryId))) options.unshift({ value: String(item.target.entryId), label: selectedEntries[item.target.entryId] ? `${selectedEntries[item.target.entryId].title} · ${selectedEntries[item.target.entryId].locale.toUpperCase()} · ${selectedEntries[item.target.entryId].status}` : `Запись #${item.target.entryId} · ${locale.toUpperCase()} · недоступна` });
    return [{ value: '0', label: 'Выберите запись' }, ...options];
  }
</script>
{#if !allowed}<EmptyState title="Нет доступа" text="У вашей роли нет права управлять настройками сайта." />
{:else}
  <Toolbar title={mode === 'site' ? 'Настройки сайта' : 'Меню'}><button class="zv-btn zv-btn--admin zv-btn--primary" disabled={!data || busy} onclick={save}>Сохранить</button></Toolbar>
  {#if config}<div class="adm-site-context"><label class="zv-field">Язык<select aria-label="Язык" class="zv-input" value={locale || config.defaultLocale} disabled={busy || !data} onchange={(event) => { const value = event.currentTarget.value; event.currentTarget.value = locale; void changeLocale(value); }}>{#each config.locales as code}<option value={code}>{code.toUpperCase()}</option>{/each}</select></label></div>{/if}
  {#if failure}<p role="alert" class="adm-error">{failure}</p>{/if}
  {#if data}
    {#if mode === 'site'}
      <section class="zv-panel adm-site-form" aria-label="Настройки сайта">
        {#each [['site.name','Название сайта'],['site.tagline','Краткое описание'],['site.description','Описание сайта'],['site.contactEmail','Контактная почта']] as [key,label]}
          <Field {label} type={key === 'site.description' ? 'textarea' : key === 'site.contactEmail' ? 'email' : 'text'} value={data.values[key as keyof typeof data.values]} onvalue={(v) => { if (data) data.values[key as keyof typeof data.values] = String(v); }} disabled={busy} error={fields[`values.${key}`]} />
        {/each}
      </section>
    {:else}
      <div class="adm-site-context"><Field label="Расположение" type="select" bind:value={placement} options={[{value:'header',label:'Шапка'},{value:'footer',label:'Подвал'}]} disabled={busy} /><Field label="Поиск записей" bind:value={search} onedit={() => { page = 1; }} disabled={busy} /></div>
      {#if entries}<div class="adm-site-actions"><button class="zv-btn zv-btn--admin" disabled={busy || page<=1} onclick={() => page--}>Предыдущие записи</button><span>{page}</span><button class="zv-btn zv-btn--admin" disabled={busy || page*entries.perPage>=entries.total} onclick={() => page++}>Следующие записи</button></div>{/if}
      <div class="adm-site-form">
      {#each data.menus[placement] as item,index (item.id)}
        <section class="zv-panel adm-site-form" aria-label={`Пункт ${index+1}`}>
          <Field label="Подпись" bind:value={item.label} disabled={busy} error={fields[`menus.${placement}.${index}.label`]} />
          <Field label="Тип ссылки" type="select" value={item.target.kind} options={[{value:'entry',label:'Запись'},{value:'url',label:'URL'}]} onvalue={(v) => target(item,v)} disabled={busy} />
          {#if item.target.kind === 'url'}<Field label="Адрес" bind:value={item.target.href} error={fields[`menus.${placement}.${index}.target.href`]} disabled={busy} />
          {:else}<Field label="Запись" type="select" value={String(item.target.entryId)} options={entryOptions(item)} onvalue={(v) => { item.target = {kind:'entry',entryId:Number(v)}; }} error={fields[`menus.${placement}.${index}.target.entryId`] || fields.menus} disabled={busy} />{/if}
          <div class="adm-site-actions"><button class="zv-btn zv-btn--admin" aria-label={`Выше: ${item.label || index+1}`} disabled={busy || index===0} onclick={() => move(index,-1)}>Выше</button><button class="zv-btn zv-btn--admin" aria-label={`Ниже: ${item.label || index+1}`} disabled={busy || index===data!.menus[placement].length-1} onclick={() => move(index,1)}>Ниже</button><button class="zv-btn zv-btn--admin zv-btn--danger" aria-label={`Удалить пункт: ${item.label || index+1}`} disabled={busy} onclick={() => data?.menus[placement].splice(index,1)}>Удалить пункт</button></div>
        </section>
      {/each}
      <button class="zv-btn zv-btn--admin" disabled={busy || data.menus[placement].length>=50} onclick={add}>Добавить пункт</button>
      </div>
    {/if}
  {:else if !failure}<p role="status">Загрузка</p>{/if}
{/if}
