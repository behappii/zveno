<script lang="ts">
  import { ApiFailure, EmptyState, Field, Toolbar, api, can, link, location, navigate, relativeDate, session } from '../../../packages/admin/src/kit/index';
  import { formLabel, listSubmissions, statusLabel, submissionsPath } from './lib/submissions';
  import type { SubmissionList } from '../src/forms/types';

  const allowed = $derived(can($session?.user ?? null, 'forms.read'));
  const search = $derived($location.search);
  const query = $derived(new URLSearchParams(search));
  let locales = $state<readonly string[]>([]);
  let loadLocalesFailed = $state(false);
  let result = $state<SubmissionList | null>(null);
  let failure = $state('');
  let forbidden = $state(false);
  let reload = $state(0);

  $effect(() => {
    locales = [];
    loadLocalesFailed = false;
    if (!allowed) return;
    let current = true;
    api.get<{ locales: readonly string[] }>('/api/cms/types').then((config) => {
      if (current) locales = config.locales;
    }, () => {
      if (current) loadLocalesFailed = true;
    });
    return () => { current = false; };
  });

  $effect(() => {
    const requestSearch = search;
    void reload;
    result = null;
    failure = '';
    forbidden = false;
    if (!allowed) return;
    let current = true;
    listSubmissions(requestSearch).then((value) => {
      if (current) result = value;
    }, (error: unknown) => {
      if (!current) return;
      if (error instanceof ApiFailure && error.status === 403) forbidden = true;
      else failure = 'Не удалось загрузить обращения.';
    });
    return () => { current = false; };
  });

  function pagePath(page: number) {
    const next = new URLSearchParams(search);
    if (page === 1) next.delete('page');
    else next.set('page', String(page));
    return submissionsPath + (next.size ? `?${next}` : '');
  }

  function filter(key: string, value: string) {
    const next = new URLSearchParams(search);
    next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
    navigate(submissionsPath + (next.size ? `?${next}` : ''));
  }
</script>

{#if !allowed || forbidden}
  <EmptyState title="Нет доступа" text="У вашей роли нет права читать обращения." />
{:else}
  <Toolbar title="Обращения" />
  <div class="adm-submission-filters">
    <Field type="select" label="Форма" value={query.get('formKey') ?? ''}
      options={[{ value: '', label: 'Все формы' }, { value: 'contact', label: formLabel('contact') }]}
      onvalue={(value) => filter('formKey', String(value))} />
    <Field type="select" label="Язык" value={query.get('locale') ?? ''}
      options={[{ value: '', label: 'Все языки' }, ...locales.map((value) => ({ value, label: value.toUpperCase() }))]}
      onvalue={(value) => filter('locale', String(value))} />
    <Field type="select" label="Статус" value={query.get('status') ?? ''}
      options={[{ value: '', label: 'Все статусы' }, { value: 'new', label: statusLabel.new }, { value: 'read', label: statusLabel.read }]}
      onvalue={(value) => filter('status', String(value))} />
  </div>
  {#if loadLocalesFailed}<p class="adm-error" role="alert">Не удалось загрузить языки сайта.</p>{/if}

  {#if failure}
    <p class="adm-error" role="alert">{failure}</p>
    <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => reload += 1}>Повторить</button>
  {:else if !result}
    <p class="adm-loading" role="status">Загрузка</p>
  {:else}
    {#if result.items.length}
      <div class="zv-table-wrap">
        <table class="zv-table">
          <thead><tr><th scope="col">Имя</th><th scope="col">Форма</th><th scope="col">Язык</th><th scope="col">Статус</th><th scope="col">Дата</th></tr></thead>
          <tbody>
            {#each result.items as item (item.id)}
              <tr>
                <td><a class="zv-navlink adm-submission-link" href={`${submissionsPath}/${item.id}${search}`} use:link>{item.name}</a></td>
                <td>{formLabel(item.formKey)}</td>
                <td><span class="zv-chip zv-chip--lang">{item.locale.toUpperCase()}</span></td>
                <td><span class="zv-tag zv-tag--sm zv-tag--md" class:zv-tag--blue={item.status === 'new'} class:zv-tag--gray={item.status === 'read'}>{statusLabel[item.status]}</span></td>
                <td><time datetime={item.createdAt}>{relativeDate(item.createdAt)}</time></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if result.page > 1}
      <EmptyState title="На этой странице нет обращений" text="Откройте первую страницу списка." />
    {:else}
      <EmptyState title="Обращений нет" text="Проверьте другие фильтры." />
    {/if}
    <p class="zv-count">Всего обращений: {result.total}</p>
    {#if result.page > 1 || result.total > result.perPage}
      <nav class="adm-submission-nav" aria-label="Страницы обращений">
        {#if result.page > 1}
          <a class="zv-btn zv-btn--admin zv-btn--secondary" href={pagePath(1)} use:link>Первая</a>
          <a class="zv-btn zv-btn--admin zv-btn--secondary" href={pagePath(result.page - 1)} rel="prev" use:link>Предыдущая</a>
        {/if}
        <span aria-current="page">Страница {result.page}</span>
        {#if result.page < Math.ceil(result.total / result.perPage)}
          <a class="zv-btn zv-btn--admin zv-btn--secondary" href={pagePath(result.page + 1)} rel="next" use:link>Следующая</a>
        {/if}
      </nav>
    {/if}
  {/if}
{/if}
