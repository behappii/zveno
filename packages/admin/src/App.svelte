<script lang="ts">
  import { onMount } from 'svelte';
  import { menuGroups, pages } from 'virtual:zveno-admin';
  import LoginPage from './LoginPage.svelte';
  import ThemesPage from './ThemesPage.svelte';
  import MediaPage from './MediaPage.svelte';
  import SiteSettingsPage from './SiteSettingsPage.svelte';
  import Sidebar from './Sidebar.svelte';
  import ExtensionPage from './ExtensionPage.svelte';
  import { ApiFailure, EmptyState, api, bootSession, can, link, location, navigate, session, staleGeneration } from './kit/index';
  import { loadAdminRegistry, type AdminRegistry } from './lib/extensions';
  import { adminPath, matchRoute, safeReturnPath } from './lib/router';

  let ready = $state(false);
  onMount(async () => {
    await bootSession();
    ready = true;
  });

  let registry = $state.raw<AdminRegistry | null>(null);
  let registryError = $state<'forbidden' | 'stale' | 'failed' | null>(null);
  let attempt = $state(0);
  const managed = $derived(Boolean($session && api.generation));
  const waiting = $derived(!ready || (managed && !registry));

  $effect(() => {
    registry = null;
    registryError = null;
    if (!managed) return;
    void attempt;
    let active = true;
    loadAdminRegistry(api).then(result => {
      if (active) registry = result;
    }).catch(error => {
      if (!active) return;
      if (error instanceof ApiFailure && error.status === 403) registryError = 'forbidden';
      else if (error instanceof ApiFailure && error.code === 'stale_generation') registryError = 'stale';
      else registryError = 'failed';
    });
    return () => { active = false; };
  });

  const path = $derived(adminPath($location.pathname));
  const builtinPages = [
    { pattern: '/media', component: MediaPage },
    { pattern: '/themes', component: ThemesPage },
    { pattern: '/settings', component: SiteSettingsPage },
  ];
  // Встроенные страницы оболочки проверяются раньше страниц модулей.
  const match = $derived(matchRoute(builtinPages, path)
    ?? (managed ? matchRoute(registry?.pages ?? [], path) : matchRoute(pages, path)));
  const denied = $derived(match && 'permission' in match.route && match.route.permission
    && !can($session?.user ?? null, match.route.permission));
  const standalone = $derived(!denied && match && 'standalone' in match.route && match.route.standalone);
  const siteGroup = $derived({
    module: 'site',
    label: 'Сайт',
    builtin: true,
    items: [
      { label: 'Медиа', href: '/admin/media', permission: undefined as string | undefined },
      ...(can($session?.user ?? null, 'themes.manage') ? [{ label: 'Темы', href: '/admin/themes', permission: 'themes.manage' }] : []),
      ...(can($session?.user ?? null, 'site.manage') ? [{ label: 'Настройки сайта', href: '/admin/settings', permission: 'site.manage' }] : []),
    ],
  });
  const moduleGroups = $derived((managed ? registry?.menuGroups ?? [] : menuGroups)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        !item.permission || can($session?.user ?? null, item.permission)),
    }))
    .filter((group) => group.items.length > 0));
  const groups = $derived([siteGroup, ...moduleGroups]);
  // Домашний раздел — первый пункт модулей; без модулей — «Медиа».
  const home = $derived((moduleGroups[0] ?? siteGroup).items[0]?.href ?? null);

  $effect(() => {
    if (waiting) return;
    if (!$session) {
      if (path !== '/login') {
        const next = encodeURIComponent($location.pathname + $location.search);
        navigate(`/admin/login?next=${next}`, { replace: true });
      }
      return;
    }
    if (path === '/login' || path === '/') {
      const next = safeReturnPath(new URLSearchParams($location.search).get('next'));
      const target = next ?? home;
      if (target) navigate(target, { replace: true });
      else if (path === '/login') navigate('/admin', { replace: true });
    }
  });
</script>

{#if waiting && registryError}
  <main class="zv-main" role="alert">
    {#if registryError === 'forbidden'}
      <EmptyState title="Доступ запрещён" text="У вашей роли нет доступа к разделам панели (403)." />
    {:else if registryError === 'stale'}
      <EmptyState title="Состав сайта изменился" text="Перечитайте данные, чтобы открыть актуальные разделы.">
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => window.location.reload()}>Перечитать данные</button>
      </EmptyState>
    {:else}
      <EmptyState title="Не удалось загрузить разделы" text="Проверьте соединение и повторите попытку.">
        <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => { attempt++; }}>Повторить</button>
      </EmptyState>
    {/if}
  </main>
{:else if waiting}
  <p class="adm-loading" role="status">Загрузка</p>
{:else if !$session}
  <LoginPage />
{:else}
  <div class="zv-shell adm-shell">
    {#if !standalone}
      <Sidebar {groups} current={$location.pathname} />
    {/if}
    <main class="zv-main">
      {#if denied}
        <div role="alert">
          <EmptyState title="Доступ запрещён" text="У вашей роли нет доступа к этой странице (403).">
            <a class="zv-navlink" href={home ?? '/admin/media'} use:link>Перейти к разделам</a>
          </EmptyState>
        </div>
      {:else if match}
        {#key path}
          {#if 'entry' in match.route}
            <ExtensionPage page={match.route} params={match.params} home={home ?? '/admin/media'} />
          {:else}
            <match.route.component params={match.params} />
          {/if}
        {/key}
      {:else if !home}
        <EmptyState
          title="Нет доступных разделов"
          text="Для вашей роли в админке пока ничего нет. Обратитесь к администратору сайта."
        />
      {:else if path !== '/' && path !== '/login'}
        <EmptyState title="Раздел не найден" text="Такой страницы в админке нет. Возможно, адрес введён с ошибкой.">
          <a class="zv-btn zv-btn--secondary" href={home} use:link>Перейти к разделам</a>
        </EmptyState>
      {/if}
    </main>
  </div>
{/if}

{#if !waiting && $staleGeneration}
  <aside class="zv-panel adm-generation-warning" role="alert">
    <strong>Состав сайта изменился</strong>
    {#if $session}
      <p class="adm-notice">Правки остались в этой вкладке. Скопируйте их перед обновлением страницы.</p>
    {:else}
      <p class="adm-notice">Обновите страницу и войдите снова.</p>
    {/if}
    <div class="adm-actions">
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => window.location.reload()}>Перечитать данные</button>
      <button class="zv-btn zv-btn--admin zv-btn--secondary" type="button" onclick={() => staleGeneration.set(false)}>Закрыть</button>
    </div>
  </aside>
{/if}
