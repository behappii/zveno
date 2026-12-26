<script lang="ts">
  import { onMount } from 'svelte';
  import { EmptyState, Field, Toolbar, api, can, link, location, navigate, session } from '../../../packages/admin/src/kit/index';
  import { byParent, listTerms, scopeQuery, taxonomyLabel, termError, termsPath } from './lib/terms';
  import type { TermInfo, TypesResponse } from './lib/types';

  const allowed = $derived(can($session?.user ?? null, 'terms.manage'));
  let config = $state<TypesResponse | null>(null);
  let items = $state<TermInfo[] | null>(null);
  let failure = $state('');
  let listFailure = $state('');
  const query = $derived(new URLSearchParams($location.search));
  const taxonomy = $derived(config?.taxonomies.find(({ name }) => name === query.get('taxonomy')) ?? config?.taxonomies[0]);
  const locale = $derived(config?.locales.find((code) => code === query.get('locale')) ?? config?.defaultLocale ?? '');
  const children = $derived(byParent(items ?? []));

  onMount(() => {
    if (allowed) api.get<TypesResponse>('/api/cms/types').then((value) => { config = value; }).catch((error) => { failure = termError(error); });
  });

  $effect(() => {
    if (!allowed || !taxonomy || !locale) return;
    items = null;
    listFailure = '';
    let current = true;
    listTerms(taxonomy.name, locale).then((value) => {
      if (current) items = value;
    }).catch((error) => {
      if (current) listFailure = termError(error);
    });
    return () => { current = false; };
  });
</script>

{#snippet tree(parent: number | null)}
  {#if children.has(parent)}
    <ul class="adm-term-tree">
      {#each children.get(parent) ?? [] as term (term.id)}
        <li>
          <a class="zv-navlink" href={`${termsPath}/${term.id}`} use:link>{term.name}</a>
          <span class="zv-count">{term.slug}</span>
          {@render tree(term.id)}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#if !allowed}
  <EmptyState title="Нет доступа" text="У вашей роли нет права управлять терминами." />
{:else}
  <Toolbar title="Термины">
    {#if taxonomy && locale}
      <a class="zv-btn zv-btn--admin zv-btn--primary" href={`${termsPath}/new?${scopeQuery(taxonomy.name, locale)}`} use:link>Добавить термин</a>
    {/if}
  </Toolbar>
  {#if config && taxonomy}
    <div class="adm-term-filters">
      <Field type="select" label="Таксономия" value={taxonomy.name}
        options={config.taxonomies.map(({ name }) => ({ value: name, label: taxonomyLabel(name) }))}
        onvalue={(value) => navigate(`${termsPath}?${scopeQuery(String(value), locale)}`)} />
      <Field type="select" label="Язык" value={locale} options={config.locales.map((value) => ({ value, label: value.toUpperCase() }))}
        onvalue={(value) => navigate(`${termsPath}?${scopeQuery(taxonomy.name, String(value))}`)} />
    </div>
  {/if}

  {#if failure || listFailure}
    <p class="adm-error" role="alert">{failure || listFailure}</p>
  {:else if config && !taxonomy}
    <EmptyState title="Нет таксономий" text="Добавьте таксономии в конфигурацию CMS." />
  {:else if items === null}
    <p class="adm-loading" role="status">Загрузка</p>
  {:else if !items.length}
    <EmptyState title="Терминов пока нет" text="Добавьте первый термин для выбранного языка." />
  {:else if taxonomy?.hierarchical}
    <section class="zv-panel" aria-label={taxonomyLabel(taxonomy.name)}>
      {@render tree(null)}
    </section>
  {:else}
    <div class="zv-table-wrap">
      <table class="zv-table adm-terms-table">
        <thead><tr><th scope="col">Название</th><th scope="col">Адрес</th></tr></thead>
        <tbody>
          {#each items as term (term.id)}
            <tr><td><a class="zv-navlink" href={`${termsPath}/${term.id}`} use:link>{term.name}</a></td><td>{term.slug}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{/if}
