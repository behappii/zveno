<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { EmptyState, Field, Toolbar, api, can, link, location, navigate, session, setNavigationGuard } from '../../../packages/admin/src/kit/index';
  import { slugify } from './lib/translit';
  import { listTerms, scopeQuery, taxonomyLabel, termError, termsApi, termsPath } from './lib/terms';
  import type { TermInfo, TypesResponse } from './lib/types';

  let { params }: { params: Record<string, string> } = $props();
  const id = untrack(() => params.id);
  const translating = untrack(() => /\/translate\/*$/.test($location.pathname));
  const allowed = $derived(can($session?.user ?? null, 'terms.manage'));
  let config = $state<TypesResponse | null>(null);
  let source = $state<TermInfo | null>(null);
  let translations = $state<TermInfo[]>([]);
  let ready = $state(false);
  let busy = $state(false);
  let confirming = $state(false);
  let failure = $state('');
  let parentError = $state('');
  let parents = $state<TermInfo[] | null>(null);
  let name = $state('');
  let slug = $state('');
  let slugTouched = $state(false);
  let locale = $state('');
  let taxonomy = $state('');
  let parent = $state('');
  let snapshot = $state<string | null>(null);
  let active = true;
  const current = () => JSON.stringify({ name, slug, locale, taxonomy, parent });
  const dirty = $derived(snapshot !== null && current() !== snapshot);
  const warnOnUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };

  $effect(() => {
    if (!allowed || !dirty) return;
    setNavigationGuard(() => window.confirm('Есть несохранённые изменения. Уйти без сохранения?'));
    window.addEventListener('beforeunload', warnOnUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', warnOnUnload);
    };
  });
  onDestroy(() => { active = false; });

  function finish(href: string) {
    if (!active) return;
    snapshot = current();
    setNavigationGuard(null);
    navigate(href);
  }
  const definition = $derived(config?.taxonomies.find((item) => item.name === taxonomy));
  const missingLocales = $derived(config?.locales.filter((code) => code !== source?.locale && !translations.some((item) => item.locale === code)) ?? []);
  const back = $derived(source && translating ? `${termsPath}/${source.id}` : `${termsPath}?${scopeQuery(taxonomy, locale)}`);

  onMount(async () => {
    if (!allowed) return;
    try {
      const query = new URLSearchParams($location.search);
      config = await api.get<TypesResponse>('/api/cms/types');
      if (id !== undefined) {
        source = await api.get<TermInfo>(`${termsApi}/${encodeURIComponent(id)}`);
        taxonomy = source.taxonomy;
        const groups = await Promise.all(config.locales.filter((code) => code !== source?.locale).map((code) => listTerms(taxonomy, code)));
        translations = groups.flat().filter((term) => term.translationGroup === source?.translationGroup);
        if (translating) locale = missingLocales[0] ?? '';
        else {
          locale = source.locale;
          name = source.name;
          slug = source.slug;
          slugTouched = true;
          parent = source.parentId?.toString() ?? '';
        }
      } else {
        taxonomy = config.taxonomies.find(({ name }) => name === query.get('taxonomy'))?.name ?? config.taxonomies[0]?.name ?? '';
        locale = config.locales.find((code) => code === query.get('locale')) ?? config.defaultLocale;
      }
      snapshot = current();
      ready = true;
    } catch (error) { failure = termError(error); }
  });

  $effect(() => {
    if (!allowed || !ready || !definition?.hierarchical || !locale) return;
    parents = null;
    parentError = '';
    let current = true;
    listTerms(taxonomy, locale).then((items) => {
      if (current) parents = items.filter((item) => translating || item.id !== source?.id);
    }).catch((error) => {
      if (current) parentError = termError(error);
    });
    return () => { current = false; };
  });

  async function run(action: () => Promise<void>) {
    if (busy || !allowed) return;
    busy = true;
    failure = '';
    try { await action(); }
    catch (error) { failure = termError(error); }
    finally { busy = false; }
  }

  const save = () => run(async () => {
    if (!name.trim() || !slug.trim()) {
      failure = 'Заполните название и адрес.';
      return;
    }
    const fields = { name, slug, parentId: definition?.hierarchical && parent ? Number(parent) : null };
    if (source && !translating) {
      await api.patch(`${termsApi}/${source.id}`, fields);
      finish(back);
    } else {
      const result = source
        ? await api.post<TermInfo>(`${termsApi}/${source.id}/translations`, { ...fields, locale })
        : await api.post<TermInfo>(termsApi, { ...fields, locale, taxonomy });
      finish(`${termsPath}?${scopeQuery(result.taxonomy, result.locale)}`);
    }
  });

  const remove = () => run(async () => {
    if (!source) return;
    await api.delete(`${termsApi}/${source.id}`);
    finish(back);
  });
</script>

{#if !allowed}
  <EmptyState title="Нет доступа" text="У вашей роли нет права управлять терминами." />
{:else}
  <Toolbar title={translating ? 'Добавить перевод' : id ? 'Редактировать термин' : 'Добавить термин'} />
  <a class="zv-navlink adm-back" href={ready ? back : termsPath} use:link>{translating ? 'К термину' : 'К терминам'}</a>
  {#if !ready && !failure}<p class="adm-loading" role="status">Загрузка</p>{/if}
  {#if ready && config && definition && (!translating || missingLocales.length)}
    <form class="zv-panel adm-term-form" onsubmit={(event) => { event.preventDefault(); save(); }}>
      {#if !source}
        <Field label="Таксономия" type="select" bind:value={taxonomy} disabled={busy} onedit={() => { parent = ''; }}
          options={config.taxonomies.map(({ name }) => ({ value: name, label: taxonomyLabel(name) }))} />
      {:else}
        <p class="zv-count">{taxonomyLabel(taxonomy)}{#if translating} · {source.name}{/if}</p>
      {/if}
      {#if !source || translating}
        <Field label="Язык" type="select" bind:value={locale} disabled={busy} onedit={() => { parent = ''; }}
          options={(translating ? missingLocales : config.locales).map((value) => ({ value, label: value.toUpperCase() }))} />
      {:else}
        <div class="zv-field">Язык<span class="adm-static">{locale.toUpperCase()}</span></div>
      {/if}
      <Field label="Название" bind:value={name} disabled={busy} onedit={() => { if (!slugTouched) slug = slugify(name); }} />
      <Field label="Адрес" bind:value={slug} disabled={busy} onedit={() => { slugTouched = true; }} />
      {#if definition?.hierarchical}
        <Field label="Родительская категория" type="select" bind:value={parent} disabled={busy || !parents}
          options={[{ value: '', label: 'Без родителя' }, ...(parents ?? []).map((term) => ({ value: String(term.id), label: term.name }))]} />
      {/if}
      {#if failure || parentError}<p class="adm-error" role="alert">{failure || parentError}</p>{/if}
      <div class="adm-term-actions">
        <button class="zv-btn zv-btn--admin zv-btn--primary" type="submit" disabled={busy || (definition?.hierarchical && !parents)}>Сохранить</button>
        {#if source && !translating && !confirming}
          <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} onclick={() => { confirming = true; }}>Удалить</button>
        {/if}
      </div>
      {#if confirming}
        <div class="adm-term-actions">
          <p>Удалить термин «{source?.name}»?</p>
          <button class="zv-btn zv-btn--admin zv-btn--danger" type="button" disabled={busy} onclick={remove}>Удалить термин</button>
          <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" disabled={busy} onclick={() => { confirming = false; }}>Отмена</button>
        </div>
      {/if}
    </form>
  {:else if failure}
    <p class="adm-error" role="alert">{failure}</p>
  {:else if ready && translating}
    <p>Переводы на все настроенные языки уже существуют.</p>
  {:else if ready}
    <EmptyState title="Нет таксономий" text="Добавьте таксономии в конфигурацию CMS." />
  {/if}
  {#if ready && source && !translating}
    <section class="zv-panel adm-term-form">
      <div class="zv-panel__head"><h2>Переводы</h2></div>
      {#each translations as term (term.id)}
        <a class="zv-navlink" href={`${termsPath}/${term.id}`} use:link>{term.locale.toUpperCase()} · {term.name}</a>
      {:else}
        <p class="zv-count">Переводов пока нет.</p>
      {/each}
      {#if missingLocales.length}
        <a class="zv-btn zv-btn--admin zv-btn--secondary" href={`${termsPath}/${source.id}/translate`} use:link>Добавить перевод</a>
      {/if}
    </section>
  {/if}
{/if}
